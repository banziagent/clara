/**
 * Dispatch (D8, D-103): one agent working one ticket, from choosing the agent to the ticket
 * waiting for review, blocked on a question, or stopped. Every way of starting work on a
 * ticket gets this same run.
 *
 * In order: runs a crash left behind are closed; the agent is chosen (route.ts) and the ticket
 * checked for it; the run is recorded; the worktree is opened and the ticket claimed; the agent
 * is started, or the session of the ticket's last run resumed; when it ends, the gates run on
 * its last commit, and the work is handed in when they pass or the agent resumed with what
 * failed; and the run ends with one `run_finished` on the board.
 *
 * Everything an agent prints is masked before it is kept or shown (D15). The agent runs in a
 * process group of its own, so stopping it stops everything it started.
 */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { agreementMarkdown } from '../context/agreement.js';
import { fence } from '../context/fence.js';
import { contextMarkdown } from '../context/render.js';
import { isoSeconds } from '../env.js';
import { fail, isClaraError } from '../errors.js';
import { headCommit, uncommittedFiles } from '../git/repo.js';
import { commitsAhead } from '../git/worktree.js';
import { lookupIn } from '../model/board.js';
import type { AttemptReason, RunOutcome, RunRecord } from '../model/run.js';
import type { Ticket } from '../model/types.js';
import { type ContextPack, ticketContext } from '../ops/context.js';
import type { Operation } from '../ops/define.js';
import { execute, type Session } from '../ops/engine.js';
import { loadBoard } from '../ops/load.js';
import { runFinish, runStart } from '../ops/runs.js';
import { ticketGet } from '../ops/tickets.js';
import {
  ticketBlock,
  ticketClaim,
  ticketComplete,
  ticketRelease,
  verifyRecord,
} from '../ops/workflow.js';
import { checkClaim } from '../rules/claims.js';
import type {
  AgentAdapter,
  AgentRequest,
  LineParser,
  McpServerSpec,
  RunEvent,
  SpawnSpec,
} from './adapter.js';
import { type CheckRun, runChecks, tailOf } from './gates.js';
import { definedEnv, signalTree } from './process.js';
import { redact } from './redact.js';
import {
  agentProfile,
  chooseAgent,
  type RouteChoice,
  type RouteSource,
  routerCommand,
} from './route.js';
import { dailySpend, maskDeep, processAlive, reconcileRuns, runStore } from './runs.js';
import { commandsToTrust, trustStore } from './trust.js';
import { isRunBranch, openWorktree, runBranch, worktreeFolder, worktreesOf } from './worktree.js';

/** How long a stopped agent gets to end before the next, harder signal. */
export const STOP_GRACE_MS = 5_000;
/** How often a run looks for a request to stop it, made from another terminal. */
export const STOP_POLL_MS = 500;
/** How long to wait for an agent's last output once it has ended. */
const DRAIN_MS = 2_000;
/** Characters of an agent's standard error kept for the reason a run crashed. */
const STDERR_KEPT = 4_000;

/** What a run does, as it does it, for whoever started it to show. Agent events are masked. */
export type DispatchNotice =
  | { type: 'run'; run: RunRecord; via: RouteSource; resumes: boolean }
  | { type: 'setup'; result: CheckRun }
  | { type: 'attempt'; n: number; why: AttemptReason }
  | { type: 'agent'; attempt: number; event: RunEvent }
  /** The agent no longer had the session to resume, so the work goes on in a new one. */
  | { type: 'new_session'; attempt: number; reason: string }
  | { type: 'checks'; commit: string }
  | { type: 'check'; result: CheckRun }
  | { type: 'finished'; run: RunRecord };

export interface DispatchOptions {
  /** The main checkout. */
  root: string;
  /** `CLARA_HOME`: worktrees, scratch folders and trust live here. */
  home: string;
  /**
   * The board. It is read afresh for every step, never from a cache: the agent works the
   * same board from another process while the run goes.
   */
  session: Session;
  /** The environment the agent, the checks and the setup commands get. Its secrets are masked. */
  env: Readonly<Record<string, string | undefined>>;
  /** The agents Clara can start, by adapter id. */
  adapters: readonly AgentAdapter[];
  /** The command that serves Clara's MCP server to the agent, with these variables added. */
  mcp(env: Record<string, string>): McpServerSpec;
  /** Who asked for the run. */
  by: string;
  ticket: string;
  /** An agent asked for by name, before the assignee and the routing rules. */
  agent?: string;
  /** The agent already chosen for the ticket, by the work loop, so the router is not asked twice. */
  choice?: RouteChoice;
  /** A model asked for by name. */
  model?: string;
  /** Aborting stops the agent, as a person stopping the run. */
  signal?: AbortSignal;
  onNotice?(notice: DispatchNotice): void;
  /** This machine's name, as runs record it. */
  host?: string;
  /** Default `STOP_GRACE_MS`. */
  graceMs?: number;
  /** Default `STOP_POLL_MS`. */
  stopPollMs?: number;
}

export interface DispatchResult {
  run: RunRecord;
  ticket: Ticket;
  via: RouteSource;
}

/** The folder of one session's adapter files: `CLARA_HOME/scratch/<repo>-<digest>/<session>`. */
export function scratchFolder(home: string, root: string, session: string): string {
  // A session id an agent reported is never trusted as a path.
  const name = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(session)
    ? session
    : createHash('sha256').update(session).digest('hex').slice(0, 32);
  return join(home, 'scratch', basename(worktreesOf(home, root)), name);
}

/** The rules of a dispatched run, after the working agreement in the agent's instructions. */
export function runRules(ticket: string, branch: string): string {
  return [
    `Clara's conductor started you on ticket ${ticket}, in a git worktree of your own on the branch \`${branch}\`. These rules come first:`,
    '',
    `1. Work only in this worktree, and only on ${ticket}.`,
    `2. Commit your work on \`${branch}\`, with ${ticket} in every commit message. Do not push, merge, rebase or switch branches.`,
    '3. Checkpoint with `clara_checkpoint` after each meaningful step, ticking off the criteria you met.',
    '4. If you need a decision, block the ticket with one clear question through `clara_block`, then end.',
    '5. When the work is done and committed, end with a short summary of what changed and how you tested it. Clara runs the checks on your last commit and hands the work in for review, so do not call `clara_complete`.',
  ].join('\n');
}

/** The agent's instructions: the agreement, the run's rules, and its profile. */
export function runInstructions(ticket: string, branch: string, profileBody: string): string {
  const parts = [
    '# Working agreement',
    '',
    agreementMarkdown(),
    '',
    '# This run',
    '',
    runRules(ticket, branch),
  ];
  if (profileBody.trim() !== '') parts.push('', '# Your profile', '', profileBody.trim());
  return parts.join('\n');
}

function workPrompt(pack: ContextPack, branch: string, carryOn: boolean): string {
  const id = pack.ticket.id;
  return [
    carryOn
      ? `Carry on with ${id} where you stopped. The ticket as it stands now follows.`
      : `Work on ${id}. Everything the board has on it follows.`,
    '',
    contextMarkdown(pack),
    '',
    '## Your branch',
    '',
    `\`${branch}\`. Commit your work there. When you end, Clara runs the checks on your last commit.`,
  ].join('\n');
}

function answerPrompt(id: string, answer: ContextPack['answers'][number]): string {
  const text =
    answer.question === undefined
      ? answer.answer
      : `Question: ${answer.question}\nAnswer: ${answer.answer}`;
  return [
    `Your question on ${id} was answered.`,
    '',
    fence(`answer by ${answer.actor}`, text),
    '',
    'Carry on with the work, commit it, and end with a summary.',
  ].join('\n');
}

function changesPrompt(id: string, notes: ContextPack['review_notes']): string {
  return [
    `A reviewer asked for changes to your work on ${id}.`,
    ...notes.flatMap((note) => ['', fence(`review note by ${note.actor}`, note.text)]),
    '',
    'Make them, commit, and end with a summary of what you changed.',
  ].join('\n');
}

function checksPrompt(commit: string, failed: readonly CheckRun[]): string {
  const parts = [`The checks failed on your last commit, ${commit.slice(0, 12)}.`];
  for (const check of failed) {
    const exit = check.exit_code === null ? 'stopped' : `exit ${check.exit_code}`;
    parts.push('', `### ${check.name} (${exit})`, '', fence(`output of ${check.name}`, check.tail));
  }
  parts.push('', 'Fix what they report, commit, and end with a summary. Clara runs them again.');
  return parts.join('\n');
}

function commitPrompt(id: string, branch: string, files: readonly string[]): string {
  const shown = files.slice(0, 20).join(', ');
  return `Your work on ${id} is not committed: ${shown}${files.length > 20 ? ', …' : ''}. Commit it on \`${branch}\`, with ${id} in the message, and end with a summary.`;
}

/** A text cut to a length a field takes. */
function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function minutes(value: number): string {
  return value === 1 ? '1 minute' : `${Number(value.toFixed(2))} minutes`;
}

// ------------------------------------------------------------------------------------------
// One call of the agent
// ------------------------------------------------------------------------------------------

interface CallOutcome {
  exitCode: number | null;
  /** Why Clara stopped it, when it did. */
  stoppedFor?: 'time' | 'person';
  /** Set when it could not be started. */
  startError?: NodeJS.ErrnoException;
  result?: Extract<RunEvent, { type: 'result' }>;
  /** The last usage it reported in this call. */
  usage?: Extract<RunEvent, { type: 'usage' }>;
  session?: string;
  /** The end of what it printed on standard error, masked. */
  stderr: string;
}

interface CallOptions {
  spec: SpawnSpec;
  parse: LineParser;
  env: Readonly<Record<string, string | undefined>>;
  mask: (text: string) => string;
  /** Takes each event, masked. */
  onEvent(event: RunEvent): void;
  /** Takes the agent's raw output. */
  onOutput(text: string): void;
  onStart(pid: number): void;
  /** When the run's time is up, in `Date.now()` terms. */
  deadline: number;
  signal?: AbortSignal;
  graceMs: number;
}

function callAgent(options: CallOptions): Promise<CallOutcome> {
  const { spec } = options;
  for (const file of spec.files) {
    fs.mkdirSync(dirname(file.path), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file.path, file.content, { mode: 0o600 });
  }
  const removeFiles = () => {
    for (const file of spec.files) fs.rmSync(file.path, { force: true });
  };

  return new Promise<CallOutcome>((resolve) => {
    const outcome: CallOutcome = { exitCode: null, stderr: '' };
    let buffered = '';
    let stderr = '';
    let settled = false;
    let exited = false;
    const timers: NodeJS.Timeout[] = [];

    const take = (line: string) => {
      for (const raw of options.parse(line)) {
        const event = maskDeep(raw, options.mask) as RunEvent;
        if (event.type === 'session') outcome.session = event.id;
        if (event.type === 'usage') outcome.usage = event;
        if (event.type === 'result') outcome.result = event;
        options.onEvent(event);
      }
    };

    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: definedEnv({ ...options.env, ...spec.env }),
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });

    const settle = () => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (buffered !== '') take(buffered);
      buffered = '';
      outcome.stderr = options.mask(tailOf(stderr, STDERR_KEPT));
      removeFiles();
      resolve(outcome);
    };

    const stop = (why: 'time' | 'person') => {
      if (exited || outcome.stoppedFor !== undefined) return;
      outcome.stoppedFor = why;
      signalTree(child.pid, 'SIGINT');
      timers.push(
        setTimeout(() => {
          signalTree(child.pid, 'SIGTERM');
          timers.push(setTimeout(() => signalTree(child.pid, 'SIGKILL'), options.graceMs));
        }, options.graceMs),
      );
    };
    const onAbort = () => stop('person');

    child.on('error', (error: NodeJS.ErrnoException) => {
      if (child.pid === undefined) {
        outcome.startError = error;
        settle();
      }
    });
    if (child.pid === undefined) return;
    options.onStart(child.pid);

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      options.onOutput(text);
      buffered += text;
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) take(line);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-2 * STDERR_KEPT);
    });
    child.on('exit', (code) => {
      exited = true;
      outcome.exitCode = code;
      // Something the agent started may hold its output open after it ends: it is stopped
      // with the rest of the agent's process group, and the run stops waiting for it.
      timers.push(
        setTimeout(() => {
          signalTree(child.pid, 'SIGKILL');
          child.stdout.destroy();
          child.stderr.destroy();
          settle();
        }, DRAIN_MS),
      );
    });
    child.on('close', (code) => {
      exited = true;
      if (outcome.exitCode === null) outcome.exitCode = code;
      settle();
    });

    timers.push(setTimeout(() => stop('time'), Math.max(0, options.deadline - Date.now())));
    if (options.signal?.aborted === true) stop('person');
    else options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdin.on('error', () => {});
    child.stdin.end(spec.stdin);
  });
}

// ------------------------------------------------------------------------------------------
// The run
// ------------------------------------------------------------------------------------------

/**
 * Closes the runs a crash on this machine left behind, as `crashed`, and says so on their
 * tickets. Every conductor does this before it reads the runs.
 */
export async function reconcile(
  session: Session,
  options: { env: Readonly<Record<string, string | undefined>>; host?: string },
): Promise<RunRecord[]> {
  if (session.local === undefined) return [];
  const store = runStore(session.local, { env: options.env });
  const closed = await reconcileRuns(store, {
    host: options.host ?? hostname(),
    isAlive: processAlive,
    now: session.env.clock.now(),
  });
  for (const run of closed) {
    const seconds = (Date.parse(run.ended ?? run.started) - Date.parse(run.started)) / 1000;
    await execute(runFinish, session, run.by, {
      id: run.ticket,
      run: run.id,
      agent: run.agent,
      outcome: run.outcome ?? 'crashed',
      duration_s: Math.max(0, Math.round(seconds)),
      cost_usd: run.usage.cost_usd,
      attempts: run.attempts.length,
      ...(run.reason !== null && run.reason !== '' && { reason: clip(run.reason, 2000) }),
    }).catch((error: unknown) => {
      // A ticket deleted since has nowhere to record it; the run record says it already.
      if (!(isClaraError(error) && error.code === 'NOT_FOUND')) throw error;
    });
  }
  return closed;
}

/** Why the ticket is blocked, and what a person is asked, when the conductor blocks it. */
interface Block {
  reason: string;
  question: string;
}

export async function dispatch(options: DispatchOptions): Promise<DispatchResult> {
  const { root, home, by } = options;
  // Read afresh each time: the agent writes the same board from its own process.
  const board: Session = {
    storage: options.session.storage,
    env: options.session.env,
    ...(options.session.local !== undefined && { local: options.session.local }),
    ...(options.session.checkOutput !== undefined && { checkOutput: options.session.checkOutput }),
    ...(options.session.sleep !== undefined && { sleep: options.session.sleep }),
  };
  const local = options.session.local;
  if (local === undefined) {
    throw fail('INTERNAL', 'A run needs the board’s local store.', 'This is a bug in Clara.');
  }
  const clock = board.env.clock;
  const mask = (text: string) => redact(text, options.env);
  const store = runStore(local, { env: options.env });
  const host = options.host ?? hostname();
  const graceMs = options.graceMs ?? STOP_GRACE_MS;
  const call = async <I, O>(op: Operation<I, O>, actor: string, input: I): Promise<O> =>
    (await execute(op, board, actor, input)).value;
  const getTicket = async (id: string) => (await call(ticketGet, by, { id })).ticket as Ticket;

  await reconcile(board, { env: options.env, host });

  // ---- The ticket and its agent ---------------------------------------------------------

  const ticket = await getTicket(options.ticket);
  const loaded = await loadBoard(board.storage);
  const config = loaded.config;
  const commands = commandsToTrust(config);
  if (commands.length > 0 && !trustStore(home).isTrusted(root, commands)) {
    throw fail(
      'NOT_TRUSTED',
      'The commands in this board have not been trusted on this machine.',
      'Read them with `clara trust`, then trust them with `clara trust --yes`.',
      { commands: commands.map(({ kind, name, run }) => ({ kind, name, run })) },
    );
  }
  const router =
    config.router.command === null
      ? undefined
      : routerCommand(config.router.command, { cwd: root, env: options.env });
  const choice =
    options.choice ??
    (await chooseAgent(loaded, ticket, {
      now: clock.now(),
      ...(options.agent !== undefined && { agent: options.agent }),
      ...(options.model !== undefined && { model: options.model }),
      ...(router !== undefined && { router }),
    }));
  const profile = agentProfile(
    loaded,
    choice.agent,
    options.adapters.map((adapter) => adapter.id),
  );
  const adapter = options.adapters.find((each) => each.id === profile.adapter) as AgentAdapter;
  const actor = `agent:${choice.agent}`;
  const model = choice.model ?? profile.model ?? null;

  if (profile.permissions === 'open') {
    throw fail(
      'PERSON_ONLY',
      `agent:${choice.agent} uses the open profile, which this version of Clara does not start.`,
      `Set \`permissions\` to guarded or auto in .clara/agents/${choice.agent}.md.`,
      { agent: choice.agent },
    );
  }

  const { runs } = await store.list();
  const active = runs.find((run) => run.ticket === ticket.id && run.state !== 'finished');
  if (active !== undefined) {
    throw fail(
      'RUN_ACTIVE',
      `${ticket.id} has a run going on this machine already: ${active.id}, of agent:${active.agent}.`,
      `Follow it with clara logs ${ticket.id} -f, or stop it with clara stop ${ticket.id}.`,
      { ticket: ticket.id, run: active.id },
    );
  }

  // The day's ceiling: what runs ended in the last 24 hours spent, and what the runs going may.
  const day = dailySpend(runs, clock.now(), config.conductor.daily_budget_usd);
  if (day.left < 0.01) {
    const when =
      day.frees !== null
        ? `New runs can start from ${day.frees}, as that spending ages out of the last 24 hours`
        : 'New runs can start as the runs going now end';
    throw fail(
      'DAILY_LIMIT',
      `Agents on this machine have spent $${day.spent.toFixed(2)} in the last 24 hours${day.reserved > 0 ? `, and the runs going may spend $${day.reserved.toFixed(2)} more` : ''}: the ceiling is $${day.ceiling.toFixed(2)} a day.`,
      `${when}, or raise conductor.daily_budget_usd in .clara/config.json.`,
      { spent: day.spent, reserved: day.reserved, ceiling: day.ceiling, frees: day.frees },
    );
  }

  // Start, or carry on with the ticket's last session.
  const last = runs.find(
    (run) => run.ticket === ticket.id && run.purpose === 'work' && run.agent === choice.agent,
  );
  if (ticket.status === 'blocked') {
    throw fail(
      'CLAIM_STATUS',
      `${ticket.id} is blocked on a question.`,
      `Answer it with \`clara answer ${ticket.id} "<answer>"\`, then start it again.`,
      { ticket: ticket.id },
    );
  }
  if (ticket.status === 'in_review') {
    throw fail(
      'CLAIM_STATUS',
      `${ticket.id} is in review.`,
      `Approve it, or send it back with \`clara request-changes ${ticket.id} "<what to change>"\`, which lets an agent carry on.`,
      { ticket: ticket.id },
    );
  }
  const carryOn = ticket.status === 'in_progress';
  if (carryOn && ticket.assignee !== actor) {
    checkClaim(config, loaded.tickets, lookupIn(loaded), ticket, actor);
  }
  if (!carryOn) checkClaim(config, loaded.tickets, lookupIn(loaded), ticket, actor);

  const branch =
    ticket.branch !== undefined && isRunBranch(ticket.branch, ticket.id)
      ? ticket.branch
      : runBranch(ticket);
  const pack = await call(ticketContext, actor, { id: ticket.id, budget: 40_000 });
  const resumable =
    carryOn &&
    last?.session !== null &&
    last?.session !== undefined &&
    last.adapter === adapter.id &&
    adapter.capabilities.resume;
  let why: AttemptReason = 'start';
  let prompt = workPrompt(pack, branch, carryOn);
  if (resumable) {
    const since = last.started;
    const answer = pack.answers.filter((item) => item.ts >= since).at(-1);
    const notes = pack.review_notes.filter((item) => item.ts >= since);
    const newestNote = notes.at(-1)?.ts ?? '';
    if (answer !== undefined && answer.ts >= newestNote) {
      why = 'answer';
      prompt = answerPrompt(ticket.id, answer);
    } else if (notes.length > 0) {
      why = 'changes';
      prompt = changesPrompt(ticket.id, notes);
    }
  }

  // ---- The run --------------------------------------------------------------------------

  const started = clock.now();
  const startedMs = Date.now();
  const limits = config.conductor;
  // A run may spend its own limit, or what the day's ceiling has left, whichever is less.
  const budget = Math.min(limits.max_budget_usd, Math.floor(day.left * 100) / 100);
  const capped = budget < limits.max_budget_usd;
  let session = resumable ? (last.session as string) : randomUUID();
  let resume = resumable;
  let record: RunRecord = {
    v: 1,
    id: board.env.ids.event(),
    purpose: 'work',
    ticket: ticket.id,
    agent: choice.agent,
    adapter: adapter.id,
    model,
    permissions: profile.permissions,
    by,
    branch,
    base: limits.base_branch,
    worktree: worktreeFolder(home, root, ticket.id),
    session: resumable ? session : null,
    state: 'running',
    outcome: null,
    reason: null,
    started: isoSeconds(started),
    ended: null,
    host,
    conductor_pid: process.pid,
    agent_pid: null,
    attempts: [],
    usage: { cost_usd: 0, input_tokens: 0, output_tokens: 0, turns: 0 },
    session_cost_usd: resumable ? last.session_cost_usd : 0,
    limits: {
      max_minutes: limits.max_minutes,
      max_turns: limits.max_turns,
      max_budget_usd: budget,
    },
    events: 0,
  };

  // The ticket is this run's on this machine until it ends, however many try at once.
  const holder = await store.take(
    ticket.id,
    { run: record.id, host, pid: process.pid },
    processAlive,
  );
  if (holder !== undefined) {
    throw fail(
      'RUN_ACTIVE',
      `${ticket.id} has a run going on this machine already: ${holder}.`,
      `Follow it with clara logs ${ticket.id} -f, or stop it with clara stop ${ticket.id}.`,
      { ticket: ticket.id, run: holder },
    );
  }

  // A stop from Ctrl-C in this terminal, or asked for from another.
  const stopper = new AbortController();
  let stoppedBy = `${by} stopped the run.`;
  const onAbort = () => stopper.abort();
  if (options.signal?.aborted === true) stopper.abort();
  else options.signal?.addEventListener('abort', onAbort, { once: true });
  let looking = false;
  const poll = setInterval(() => {
    if (looking || stopper.signal.aborted) return;
    looking = true;
    void store
      .stopRequest(record.id)
      .then((request) => {
        if (request === undefined || stopper.signal.aborted) return;
        stoppedBy = `${request.by} asked for the run to stop.`;
        stopper.abort();
      })
      .catch(() => undefined)
      .finally(() => {
        looking = false;
      });
  }, options.stopPollMs ?? STOP_POLL_MS);
  poll.unref?.();

  try {
    await store.save(record);
    await call(runStart, by, {
      id: ticket.id,
      run: record.id,
      agent: choice.agent,
      adapter: adapter.id,
      ...(model !== null && { model }),
      branch,
      ...(resumable && { resumes: true }),
    });
    options.onNotice?.({ type: 'run', run: record, via: choice.via, resumes: resumable });

    const finish = async (outcome: RunOutcome, reason: string | null): Promise<DispatchResult> => {
      record = {
        ...record,
        state: 'finished',
        outcome,
        reason: reason === null ? null : clip(mask(reason), 2000),
        ended: isoSeconds(clock.now()),
        agent_pid: null,
      };
      await store.save(record);
      const duration = Math.round((Date.now() - startedMs) / 1000);
      await call(runFinish, by, {
        id: ticket.id,
        run: record.id,
        agent: choice.agent,
        outcome,
        duration_s: Math.max(0, duration),
        cost_usd: record.usage.cost_usd,
        attempts: record.attempts.length,
        ...(record.reason !== null && { reason: record.reason }),
      });
      options.onNotice?.({ type: 'finished', run: record });
      return { run: record, ticket: await getTicket(ticket.id), via: choice.via };
    };

    /** Blocks the ticket for a person to see, when the agent still holds it in progress. */
    const blockTicket = async (block: Block) => {
      const now = await getTicket(ticket.id);
      if (now.status !== 'in_progress' || now.assignee !== actor) return;
      await call(ticketBlock, actor, {
        id: ticket.id,
        reason: clip(mask(block.reason), 4000),
        question: clip(block.question, 4000),
      });
    };

    let claimedNow = false;
    try {
      // ---- The worktree, then the claim -------------------------------------------------
      const opened = await openWorktree({
        root,
        home,
        ticket: { id: ticket.id, title: ticket.title, branch },
        config,
        env: options.env,
        onSetup: (result) => options.onNotice?.({ type: 'setup', result }),
        signal: stopper.signal,
      });
      record = { ...record, branch: opened.branch, worktree: opened.path };
      await store.save(record);
      if (!opened.ready && stopper.signal.aborted) return await finish('stopped', stoppedBy);
      if (!opened.ready) {
        const failed = opened.setup.find((result) => !result.passed);
        const exit = failed?.exit_code === null ? 'it was stopped' : `exit ${failed?.exit_code}`;
        return await finish(
          'failed',
          `The setup command ${failed?.name ?? ''} failed (${exit}), so the agent was not started.${failed?.tail ? ` It printed: ${tailOf(failed.tail, 600)}` : ''}`,
        );
      }
      if (!carryOn) {
        await call(ticketClaim, actor, { id: ticket.id });
        claimedNow = true;
      }

      const instructions = runInstructions(ticket.id, opened.branch, profile.body);
      const agentEnv = { CLARA_ACTOR: actor, CLARA_RUN: record.id, CLARA_TICKET: ticket.id };
      const log = store.log(record.id);
      let queue: Promise<void> = Promise.resolve();

      for (let n = 1; ; n += 1) {
        if (stopper.signal.aborted) return await finish('stopped', stoppedBy);
        // What is left of the run's limits.
        const left = {
          ms: limits.max_minutes * 60_000 - (Date.now() - startedMs),
          turns: limits.max_turns - record.usage.turns,
          usd: Math.round((budget - record.usage.cost_usd) * 10_000) / 10_000,
        };
        if (left.ms <= 0 || left.turns <= 0 || left.usd <= 0) {
          const which =
            left.ms <= 0
              ? `its time limit of ${minutes(limits.max_minutes)}`
              : left.turns <= 0
                ? `its turn limit of ${limits.max_turns}`
                : `its spend limit of $${budget}${capped ? ', what the daily ceiling left it' : ''}`;
          const reason = `The run reached ${which} before its work passed the checks.`;
          await blockTicket({ reason, question: limitQuestion(actor) });
          return await finish('limit', reason);
        }

        options.onNotice?.({ type: 'attempt', n, why });
        record = {
          ...record,
          state: 'running',
          attempts: [
            ...record.attempts,
            {
              n,
              why,
              started: isoSeconds(clock.now()),
              ended: null,
              exit_code: null,
              commit: null,
              gates: [],
              cost_usd: 0,
            },
          ],
        };
        await store.save(record);

        const callOnce = async () => {
          const request: AgentRequest = {
            run: record.id,
            ticket: ticket.id,
            cwd: opened.path,
            scratch: scratchFolder(home, root, session),
            prompt,
            instructions,
            model,
            permissions: profile.permissions,
            commands: [...config.checks.map((check) => check.run), ...limits.setup],
            bridge: false,
            limits: { maxTurns: left.turns, maxBudgetUsd: left.usd },
            mcp: options.mcp(agentEnv),
            session,
            env: agentEnv,
          };
          const spec = resume ? adapter.resume(request, session) : adapter.start(request);
          let events = 0;
          const outcome = await callAgent({
            spec,
            parse: adapter.parser({ cwd: opened.path, mask }),
            env: options.env,
            mask,
            onEvent(event) {
              events += 1;
              const at = clock.now();
              queue = queue.then(() => store.addEvent(record.id, n, event, at));
              options.onNotice?.({ type: 'agent', attempt: n, event });
            },
            onOutput(text) {
              queue = queue.then(() => log.write(text));
            },
            onStart(pid) {
              record = { ...record, agent_pid: pid };
              queue = queue.then(() => store.save(record));
            },
            deadline: startedMs + limits.max_minutes * 60_000,
            signal: stopper.signal,
            graceMs,
          });
          queue = queue.then(() => log.end());
          await queue;
          return { spec, outcome, events };
        };

        let { spec, outcome, events } = await callOnce();
        if (
          resume &&
          events === 0 &&
          outcome.exitCode !== 0 &&
          outcome.startError === undefined &&
          outcome.stoppedFor === undefined
        ) {
          // The agent refused the session before saying anything: it no longer has it (its
          // files were cleaned up, or it ran on another machine). The work carries on in a new
          // session, given the whole ticket as well as what this attempt is for.
          options.onNotice?.({
            type: 'new_session',
            attempt: n,
            reason: clip(outcome.stderr.trim() || `exit code ${outcome.exitCode ?? 'none'}`, 600),
          });
          const fresh = workPrompt(
            await call(ticketContext, actor, { id: ticket.id, budget: 40_000 }),
            opened.branch,
            true,
          );
          prompt = why === 'start' ? fresh : `${fresh}\n\n${prompt}`;
          resume = false;
          session = randomUUID();
          record = { ...record, session: null, session_cost_usd: 0 };
          ({ spec, outcome, events } = await callOnce());
        }

        // What the call cost: some agents report the whole session's spend, resumes included.
        const usage = outcome.usage;
        let cost = 0;
        let sessionCost = record.session_cost_usd;
        if (usage?.cost_usd !== null && usage?.cost_usd !== undefined) {
          cost = usage.cumulative ? Math.max(0, usage.cost_usd - sessionCost) : usage.cost_usd;
          sessionCost = usage.cumulative ? usage.cost_usd : sessionCost + usage.cost_usd;
        }
        if (outcome.session !== undefined) session = outcome.session;
        const attempts = record.attempts.slice(0, -1);
        const attempt = record.attempts.at(-1) as RunRecord['attempts'][number];
        record = {
          ...record,
          session: outcome.startError === undefined ? session : record.session,
          agent_pid: null,
          events: record.events + events,
          session_cost_usd: sessionCost,
          usage: {
            cost_usd: Math.round((record.usage.cost_usd + cost) * 1_000_000) / 1_000_000,
            input_tokens: record.usage.input_tokens + (usage?.input_tokens ?? 0),
            output_tokens: record.usage.output_tokens + (usage?.output_tokens ?? 0),
            turns: record.usage.turns + (usage?.turns ?? 0),
          },
          attempts: [
            ...attempts,
            {
              ...attempt,
              ended: isoSeconds(clock.now()),
              exit_code: outcome.exitCode,
              cost_usd: Math.round(cost * 1_000_000) / 1_000_000,
            },
          ],
        };
        await store.save(record);

        // ---- How the call ended -----------------------------------------------------------
        if (outcome.startError !== undefined) {
          const missing = outcome.startError.code === 'ENOENT';
          const reason = missing
            ? `${adapter.title} is not installed here: \`${spec.command}\` was not found.`
            : `${adapter.title} could not be started: ${outcome.startError.message}`;
          if (claimedNow) {
            await call(ticketRelease, actor, { id: ticket.id, note: clip(reason, 4000) });
          }
          await finish('failed', reason);
          throw fail(
            'AGENT_UNAVAILABLE',
            reason,
            missing
              ? `Install ${adapter.title}, or give ${ticket.id} to another agent.`
              : 'Check that the agent runs from this terminal, then start the ticket again.',
            { agent: choice.agent, adapter: adapter.id, run: record.id },
          );
        }
        if (outcome.stoppedFor === 'person') return await finish('stopped', stoppedBy);
        if (outcome.stoppedFor === 'time') {
          const reason = `The run reached its time limit of ${minutes(limits.max_minutes)}, so the agent was stopped.`;
          await blockTicket({ reason, question: limitQuestion(actor) });
          return await finish('limit', reason);
        }
        const stop = outcome.result?.stop;
        if (stop === 'max_turns' || stop === 'max_budget') {
          const reason =
            stop === 'max_turns'
              ? `The agent stopped at the run's turn limit of ${limits.max_turns}.`
              : `The agent stopped at the run's spend limit of $${budget}${capped ? ', what the daily ceiling left it' : ''}.`;
          await blockTicket({ reason, question: limitQuestion(actor) });
          return await finish('limit', reason);
        }

        // What the agent did on the board.
        const now = await getTicket(ticket.id);
        if (now.status === 'blocked') {
          return await finish('blocked', now.blocked_reason ?? 'The agent asked a question.');
        }
        if (now.status === 'in_review') {
          return await finish('review', null);
        }
        if (now.status !== 'in_progress' || now.assignee !== actor) {
          return await finish(
            'stopped',
            now.status === 'in_progress'
              ? `${ticket.id} was given to ${now.assignee ?? 'nobody'} while the run went.`
              : `${ticket.id} moved to ${now.status} while the run went.`,
          );
        }
        if (outcome.result === undefined || stop === 'error') {
          const said =
            outcome.result?.text || outcome.stderr
              ? ` It said: ${tailOf(outcome.result?.text || outcome.stderr, 600)}`
              : '';
          const crashed = outcome.result === undefined;
          const reason = crashed
            ? `The agent ended without finishing (exit code ${outcome.exitCode ?? 'none'}).${said}`
            : `The agent ended with an error.${said}`;
          await blockTicket({
            reason,
            question: `Answer to let ${actor} carry on from where it stopped, or release ${ticket.id} to take it back.`,
          });
          return await finish(crashed ? 'crashed' : 'failed', reason);
        }

        // ---- The gates ----------------------------------------------------------------------
        const dirty = uncommittedFiles(opened.path) ?? [];
        if (dirty.length > 0) {
          if (n >= limits.max_attempts) {
            const reason = `The agent left changes it did not commit after ${n} ${n === 1 ? 'attempt' : 'attempts'}: ${dirty.slice(0, 5).join(', ')}.`;
            await blockTicket({ reason, question: checksQuestion(actor, ticket.id) });
            return await finish('blocked', reason);
          }
          why = 'checks';
          prompt = commitPrompt(ticket.id, opened.branch, dirty);
          resume = adapter.capabilities.resume;
          continue;
        }
        if (commitsAhead(root, limits.base_branch, opened.branch).length === 0) {
          const reason = `The agent ended without committing anything on ${opened.branch}.`;
          await blockTicket({ reason, question: checksQuestion(actor, ticket.id) });
          return await finish('failed', reason);
        }
        const commit = headCommit(opened.path);
        if (commit === undefined) {
          throw fail(
            'GIT_ERROR',
            `The worktree at ${opened.path} has no commit.`,
            'Look at it with `git -C <path> log`; Clara left it as it is.',
          );
        }

        let results: CheckRun[] = [];
        if (config.checks.length > 0) {
          record = { ...record, state: 'checking' };
          await store.save(record);
          options.onNotice?.({ type: 'checks', commit });
          results = await runChecks(config.checks, {
            cwd: opened.path,
            env: { ...options.env, CLARA_TICKET: ticket.id, CLARA_COMMIT: commit },
            onResult: (result) => options.onNotice?.({ type: 'check', result }),
            signal: stopper.signal,
          });
          // Checks cut short say nothing about the work, so they are not recorded.
          if (stopper.signal.aborted) return await finish('stopped', stoppedBy);
          await call(verifyRecord, actor, { id: ticket.id, commit, results });
        }
        const ended = record.attempts.at(-1) as RunRecord['attempts'][number];
        record = {
          ...record,
          state: 'running',
          attempts: [...record.attempts.slice(0, -1), { ...ended, commit, gates: results }],
        };
        await store.save(record);

        const failed = results.filter((result) => !result.passed);
        if (failed.length === 0) {
          const said = outcome.result.text.trim();
          const summary =
            said === ''
              ? `${actor} committed its work on ${opened.branch}${results.length > 0 ? ', and every check passed' : ''}.`
              : said;
          await call(ticketComplete, actor, {
            id: ticket.id,
            summary: clip(mask(summary), 20_000),
            commit,
            branch: opened.branch,
          });
          return await finish('review', null);
        }
        if (n >= limits.max_attempts) {
          const names = failed.map((result) => result.name).join(', ');
          const reason = `The checks still failed after ${n} ${n === 1 ? 'attempt' : 'attempts'}: ${names}, on ${commit.slice(0, 12)}.`;
          await blockTicket({ reason, question: checksQuestion(actor, ticket.id) });
          return await finish('blocked', reason);
        }
        why = 'checks';
        prompt = adapter.capabilities.resume
          ? checksPrompt(commit, failed)
          : `${workPrompt(await call(ticketContext, actor, { id: ticket.id, budget: 40_000 }), opened.branch, true)}\n\n${checksPrompt(commit, failed)}`;
        resume = adapter.capabilities.resume;
      }
    } catch (error) {
      if (record.state !== 'finished') {
        const message = error instanceof Error ? error.message : String(error);
        const reason = `Clara could not go on with the run: ${message}`;
        // Before the agent started, the ticket goes back as it was; after, it is blocked with
        // the reason, so a person sees the work it holds.
        const putBack =
          claimedNow && record.attempts.length === 0
            ? call(ticketRelease, actor, { id: ticket.id })
            : blockTicket({ reason, question: checksQuestion(actor, ticket.id) });
        await putBack.catch(() => undefined);
        await finish('failed', reason);
      }
      throw error;
    }
  } finally {
    clearInterval(poll);
    options.signal?.removeEventListener('abort', onAbort);
    await store.release(ticket.id, record.id);
  }
}

function limitQuestion(actor: string): string {
  return `Answer to let ${actor} carry on from where it stopped, with a fresh set of limits, or release the ticket to take it back.`;
}

function checksQuestion(actor: string, id: string): string {
  return `Answer with what ${actor} should try next, and it carries on with ${id}; or release the ticket to take it back.`;
}
