/**
 * The work loop (D8, D-104): find the tickets agents can work, route each one, start as many
 * as the limits allow, and when one finishes, start whatever it unblocked. Each run is a
 * dispatch (dispatch.ts); this module decides which tickets run, and when.
 *
 * The plan it prints with `--dry-run` is the same reading of the board: the tickets agents
 * can work, in waves of tickets that can run together.
 */
import { type ClaraError, fail, isClaraError } from '../errors.js';
import { baseCommit, branchExists, commitsAhead } from '../git/worktree.js';
import { activeSprintOf, type Board, lookupIn } from '../model/board.js';
import { landingBranch, landingEpic } from '../model/landing.js';
import type { RunRecord } from '../model/run.js';
import type { AgentProfile, Runtime, Ticket } from '../model/types.js';
import { BRANCH } from '../model/values.js';
import { loadBoard } from '../ops/load.js';
import { compareReady } from '../rules/ready.js';
import {
  type DispatchNotice,
  type DispatchOptions,
  detectOnce,
  dispatch,
  reconcile,
} from './dispatch.js';
import { agentProfile, chooseAgent, type RouteChoice, routerCommand } from './route.js';
import { type DailySpend, dailySpend, runStore } from './runs.js';
import { commandsToTrust, trustStore } from './trust.js';

/** How often `--watch` looks at the board again when nothing it runs has ended. */
export const WATCH_POLL_MS = 5000;

// ------------------------------------------------------------------------------------------
// What agents can work
// ------------------------------------------------------------------------------------------

/** A ticket an agent can work: one to start, or one to carry on. */
export interface Candidate {
  ticket: Ticket;
  /** True for a ticket an agent holds, to carry on where its last run left off. */
  carriesOn: boolean;
}

/** The run of the ticket that ended last on this machine, if any. */
function lastRun(runs: readonly RunRecord[], id: string): RunRecord | undefined {
  // The run store lists newest first.
  return runs.find((run) => run.ticket === id && run.purpose === 'work');
}

/**
 * Whether an agent can carry on a ticket it holds: its last run here ended, not because a
 * person stopped it, and the ticket is back in progress, after an answer or a change
 * requested in review. A ticket an agent works in a person's own session has no run here,
 * and is left to that session.
 */
function carriesOn(ticket: Ticket, runs: readonly RunRecord[]): boolean {
  if (ticket.status !== 'in_progress' || ticket.assignee?.startsWith('agent:') !== true) {
    return false;
  }
  const run = lastRun(runs, ticket.id);
  return (
    run !== undefined &&
    run.state === 'finished' &&
    run.outcome !== 'stopped' &&
    `agent:${run.agent}` === ticket.assignee
  );
}

/** Not assigned, or assigned to an agent: the tickets a person has are theirs. */
function forAgents(ticket: Ticket): boolean {
  return ticket.assignee === undefined || ticket.assignee.startsWith('agent:');
}

/**
 * The tickets agents can work now, in the order to start them: the ones to carry on first,
 * then the ready ones, the active sprint's first, by priority, then rank.
 */
export function candidates(board: Board, runs: readonly RunRecord[]): Candidate[] {
  const lookup = lookupIn(board);
  const sprint = activeSprintOf(board.sprints.values())?.id;
  const going = new Set(runs.filter((run) => run.state !== 'finished').map((run) => run.ticket));
  const carry: Ticket[] = [];
  const ready: Ticket[] = [];
  for (const ticket of board.tickets.values()) {
    if (going.has(ticket.id)) continue;
    if (carriesOn(ticket, runs)) carry.push(ticket);
    else if (
      ticket.status === 'todo' &&
      ticket.type !== 'epic' &&
      forAgents(ticket) &&
      ticket.depends_on.every((id) => lookup(id)?.status === 'done')
    ) {
      ready.push(ticket);
    }
  }
  const order = (a: Ticket, b: Ticket) => compareReady(a, b, sprint);
  return [
    ...carry.sort(order).map((ticket) => ({ ticket, carriesOn: true })),
    ...ready.sort(order).map((ticket) => ({ ticket, carriesOn: false })),
  ];
}

/**
 * The tickets `ticket` depends on whose approved work is not in the base branch yet (D-110).
 * Under `on_approve: merge`, approving a ticket records it done and then merges its branch,
 * so for a moment, or for as long as a merge is refused, it is done without its work being
 * where a new worktree starts from. A ticket that depends on it waits until the merge, so its
 * agent starts from the work it builds on. Only under `merge`: a pull request may be squashed,
 * and with `none` landing is a person's own business, so in neither can Clara tell. Under
 * `land_per: epic`, approving merges a ticket of an epic into the epic's branch whatever
 * `on_approve` says, so a ticket there waits for the work of its epic it depends on (D-179).
 */
export function unlanded(root: string, board: Board, ticket: Ticket): string[] {
  const conductor = board.config.conductor;
  if (conductor.on_approve === 'none') return [];
  if (conductor.on_approve !== 'merge' && landingEpic(conductor, ticket) === undefined) return [];
  const target = landingBranch(conductor, ticket);
  const from = baseCommit(root, target);
  if (from === undefined) return [];
  const lookup = lookupIn(board);
  return ticket.depends_on.filter((id) => {
    const before = lookup(id);
    // Only work that lands where this ticket starts from.
    if (before === undefined || landingBranch(conductor, before) !== target) return false;
    const branch = before.branch;
    return (
      branch !== undefined &&
      BRANCH.test(branch) &&
      branchExists(root, branch) &&
      commitsAhead(root, from, branch).length > 0
    );
  });
}

// ------------------------------------------------------------------------------------------
// The plan (--dry-run)
// ------------------------------------------------------------------------------------------

export interface PlannedTicket extends Candidate {
  /** The agent the routing chooses; null when the board's router decides at the time. */
  choice: RouteChoice | null;
}

/** Where a runtime's agents run, as a refusal says it. */
const RUNS: Record<Runtime, string> = {
  local: 'on a machine, with `clara work` or `clara start`',
  actions: 'in GitHub Actions, in the clara-work workflow',
};

/**
 * Refuses a ticket whose agent runs elsewhere (D8, D-133): a loop on a machine leaves the
 * tickets of `runtime: actions` agents to the workflow, and the workflow leaves the rest to
 * the machines. Starting one ticket by hand with `clara start` is not a loop, and is not asked.
 */
export function inRuntime(ticket: Ticket, profile: AgentProfile, runtime: Runtime): void {
  if (profile.runtime === runtime) return;
  throw fail(
    'OTHER_RUNTIME',
    `${ticket.id} is for agent:${profile.name}, which runs ${RUNS[profile.runtime]}.`,
    profile.runtime === 'actions'
      ? `The clara-work workflow takes it on its next run; \`clara start ${ticket.id}\` starts it here instead.`
      : `Work it on a machine with \`clara work\`, or set \`runtime: actions\` in .clara/agents/${profile.name}.md.`,
    { agent: profile.name, runtime: profile.runtime },
  );
}

export interface WorkPlan {
  /** Tickets that can run together, wave after wave: each waits only on earlier waves. */
  waves: PlannedTicket[][];
  /** Tickets no agent would take, and why. */
  unrouted: { ticket: Ticket; reason: string }[];
  /** Tickets that wait on work the plan does not do: a person's, or work held elsewhere. */
  waiting: { ticket: Ticket; on: string[] }[];
  /** `review.mode`: under `human` and `agent`, the next wave waits for approvals. */
  reviewMode: Board['config']['review']['mode'];
  maxParallel: number;
}

/**
 * What a work loop would do, without starting anything: the tickets agents can work now,
 * then the ones they unblock, wave by wave. The router command is not run; tickets it would
 * route say so.
 */
export async function planWork(
  board: Board,
  runs: readonly RunRecord[],
  options: { now: Date; adapters: readonly string[]; runtime?: Runtime },
): Promise<WorkPlan> {
  const lookup = lookupIn(board);
  const sprint = activeSprintOf(board.sprints.values())?.id;
  const order = (a: PlannedTicket, b: PlannedTicket) => compareReady(a.ticket, b.ticket, sprint);
  const unrouted: WorkPlan['unrouted'] = [];

  const route = async (ticket: Ticket): Promise<RouteChoice | null | undefined> => {
    if (ticket.assignee === undefined && board.config.router.command !== null) return null;
    try {
      const choice = await chooseAgent(board, ticket, { now: options.now });
      const profile = agentProfile(board, choice.agent, options.adapters);
      inRuntime(ticket, profile, options.runtime ?? 'local');
      return choice;
    } catch (error) {
      if (!isClaraError(error)) throw error;
      unrouted.push({ ticket, reason: error.message });
      return undefined;
    }
  };

  // Every ticket the loop could reach: ready or carried on now, and the todo ones after them.
  const now = candidates(board, runs);
  const nowIds = new Set(now.map((each) => each.ticket.id));
  const going = new Set(runs.filter((run) => run.state !== 'finished').map((run) => run.ticket));
  const later = [...board.tickets.values()].filter(
    (ticket) =>
      !nowIds.has(ticket.id) &&
      !going.has(ticket.id) &&
      ticket.status === 'todo' &&
      ticket.type !== 'epic' &&
      forAgents(ticket),
  );

  const pending = new Map<string, PlannedTicket>();
  for (const candidate of [...now, ...later.map((ticket) => ({ ticket, carriesOn: false }))]) {
    const choice = await route(candidate.ticket);
    if (choice !== undefined) pending.set(candidate.ticket.id, { ...candidate, choice });
  }

  // A dependency is met when it is done, or when an earlier wave does it.
  const planned = new Set<string>();
  const met = (id: string) => planned.has(id) || lookup(id)?.status === 'done';
  const waves: PlannedTicket[][] = [];
  for (;;) {
    const wave = [...pending.values()].filter(
      (each) => each.carriesOn || each.ticket.depends_on.every(met),
    );
    if (wave.length === 0) break;
    for (const each of wave) pending.delete(each.ticket.id);
    for (const each of wave) planned.add(each.ticket.id);
    waves.push(wave.sort(order));
  }
  const waiting = [...pending.values()]
    .sort(order)
    .map(({ ticket }) => ({ ticket, on: ticket.depends_on.filter((id) => !met(id)) }));

  return {
    waves,
    unrouted,
    waiting,
    reviewMode: board.config.review.mode,
    maxParallel: board.config.conductor.max_parallel,
  };
}

// ------------------------------------------------------------------------------------------
// The loop
// ------------------------------------------------------------------------------------------

export type WorkNotice =
  /** What one run is doing, as `clara start` prints it, tagged with its ticket. */
  | { type: 'run'; ticket: string; notice: DispatchNotice }
  /** A ticket no agent takes, said once, and not tried again until the ticket changes. */
  | { type: 'skipped'; ticket: string; code: string; message: string; hint: string }
  /** New runs wait: the daily ceiling is spent. Said once each time it happens. */
  | { type: 'paused'; day: DailySpend }
  /** Room again under the ceiling. */
  | { type: 'resumed' }
  /**
   * A ticket whose dependencies are done, but not all merged into the base branch yet. Said
   * once; it starts once they are.
   */
  | { type: 'waiting'; ticket: string; on: string[]; base: string }
  /** A ticket's turn is over: its run ended, and the review after it, however they ended. */
  | { type: 'ended'; ticket: string }
  /** With `--watch`: nothing to do, so the loop waits for the board to change. */
  | { type: 'idle' };

export interface WorkOptions
  extends Omit<DispatchOptions, 'ticket' | 'agent' | 'model' | 'choice' | 'onNotice'> {
  /** Keep looking for work until stopped, instead of ending when there is none. */
  watch?: boolean;
  /**
   * Work only the tickets that can start now, and end when their runs do: what they unblock
   * waits for the next loop. For a scheduled job with a bound on its time.
   */
  once?: boolean;
  /** At most this many runs at once, instead of `conductor.max_parallel`. */
  maxParallel?: number;
  /** Default `WATCH_POLL_MS`. */
  pollMs?: number;
  /**
   * Where this loop runs: it works only the tickets of agents whose profile says so, and skips
   * the rest once each (OTHER_RUNTIME). Default `local`.
   */
  runtime?: Runtime;
  onNotice?: (notice: WorkNotice) => void;
  /**
   * Called each time the loop looks at the board, before it reads it: `clara work` makes the
   * tickets routines are due here, so a worker left watching makes them on the day.
   */
  beforeLook?: () => Promise<void>;
}

export interface WorkResult {
  /** Every run the loop started, as each ended, in the order they ended: a review after its work. */
  runs: RunRecord[];
  skipped: { ticket: string; code: string; message: string }[];
  /** True when it ended with work left that the daily ceiling kept from starting. */
  paused: boolean;
  /** True when it was stopped. */
  stopped: boolean;
}

/** Errors that end the whole loop, not one ticket's turn: nothing else would go better. */
const FATAL = new Set(['NOT_TRUSTED', 'INTERNAL']);

interface Going {
  ticket: string;
  agent: string;
  done: Promise<void>;
}

/**
 * Works the board: starts every ticket agents can work, up to `conductor.max_parallel` at
 * once and each agent's own `max_parallel`, and starts what each run unblocks as it ends.
 * Without `watch` it ends once nothing is ready and nothing runs. Stopping it stops every run.
 */
export async function work(options: WorkOptions): Promise<WorkResult> {
  const { session } = options;
  const store =
    session.local === undefined ? undefined : runStore(session.local, { env: options.env });
  const adapters = options.adapters.map((adapter) => adapter.id);
  // Each program is probed once for the loop. One found missing or signed out sets its agent
  // aside for the loop (AGENT_UNAVAILABLE), as before.
  const detect = options.detect ?? detectOnce(options.env);
  const pollMs = options.pollMs ?? WATCH_POLL_MS;
  const result: WorkResult = { runs: [], skipped: [], paused: false, stopped: false };
  const notify = (notice: WorkNotice) => options.onNotice?.(notice);
  const listRuns = async () => (store === undefined ? [] : (await store.list()).runs);

  // Every run stops when the loop is stopped, or when something goes wrong that no one
  // ticket explains, such as a bug; then the loop waits for them all, and raises it.
  const stop = new AbortController();
  const stopAll = () => stop.abort();
  if (options.signal?.aborted === true) stop.abort();
  else options.signal?.addEventListener('abort', stopAll, { once: true });
  let failure: unknown;
  const failed = (error: unknown) => {
    failure ??= error;
    stopAll();
  };

  // The loop sleeps until a run ends, the loop is stopped, or with --watch, a while passes.
  let wake: () => void = () => undefined;
  const nap = (ms: number | null) =>
    new Promise<void>((resolve) => {
      const timer = ms === null ? undefined : setTimeout(resolve, ms);
      wake = () => {
        if (timer !== undefined) clearTimeout(timer);
        resolve();
      };
    });
  stop.signal.addEventListener('abort', () => wake(), { once: true });

  // Tickets not to try again until they change: ones skipped, and ones a run here ended. The
  // stamp is the whole ticket when set aside, read after the run, which changes it. Its
  // `updated` alone would miss an answer given within the second the run ended.
  const setAside = new Map<string, string>();
  const stamp = (ticket: Ticket) => JSON.stringify(ticket);
  const setAsideNow = async (id: string) => {
    const ticket = (await loadBoard(session.storage)).tickets.get(id);
    if (ticket !== undefined) setAside.set(id, stamp(ticket));
  };
  // Agents that could not be started: tickets routed to them wait for another loop.
  const unavailable = new Map<string, ClaraError>();
  const going = new Map<string, Going>();
  // Tickets said to wait for their dependencies' work to land, so it is said once.
  const waiting = new Set<string>();
  let paused = false;
  let idle = false;
  // Counts runs ending, so a run that ended while the board was read is not missed.
  let ended = 0;
  let firstFound: Set<string> | undefined;

  const skip = (id: string, error: ClaraError) => {
    result.skipped.push({ ticket: id, code: error.code, message: error.message });
    notify({
      type: 'skipped',
      ticket: id,
      code: error.code,
      message: error.message,
      hint: error.hint,
    });
  };

  const launch = (ticket: Ticket, choice: RouteChoice): Promise<void> => {
    // The next run starts once this one has saved its record, so the spend it may reserve
    // counts against the daily ceiling before the next run is measured against it.
    let saved: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      saved = resolve;
    });
    const done = dispatch({
      ...options,
      ticket: ticket.id,
      choice,
      detect,
      signal: stop.signal,
      onNotice(notice) {
        if (notice.type === 'run') saved();
        notify({ type: 'run', ticket: ticket.id, notice });
      },
    })
      .then(async ({ run, review }) => {
        result.runs.push(run);
        const reviewed = review !== undefined && 'run' in review ? review.run : undefined;
        if (reviewed !== undefined) result.runs.push(reviewed);
        // Work its reviewer sent back carries on in this loop with the note. The reviewer sends
        // a ticket back at most conductor.max_attempts times, then leaves it to a person.
        if (reviewed?.outcome !== 'changes') await setAsideNow(ticket.id);
      })
      .catch(async (error: unknown) => {
        if (!isClaraError(error) || FATAL.has(error.code)) return failed(error);
        // Another process started a run first; the ceiling is measured again next time round.
        if (error.code === 'DAILY_LIMIT') return;
        if (error.code === 'AGENT_UNAVAILABLE') unavailable.set(choice.agent, error);
        skip(ticket.id, error);
        await setAsideNow(ticket.id);
      })
      .catch(failed)
      .finally(() => {
        going.delete(ticket.id);
        notify({ type: 'ended', ticket: ticket.id });
        ended += 1;
        saved();
        wake();
      });
    going.set(ticket.id, { ticket: ticket.id, agent: choice.agent, done });
    return started;
  };

  /** Starts what can start now. */
  const fill = async () => {
    await options.beforeLook?.();
    const board = await loadBoard(session.storage);
    const commands = commandsToTrust(board.config, board.agents.values());
    if (commands.length > 0 && !trustStore(options.home).isTrusted(options.root, commands)) {
      // The person who started the loop trusted the commands; they have changed since.
      throw fail(
        'NOT_TRUSTED',
        'The commands in this board changed, and have not been trusted on this machine.',
        'Read them with `clara trust`, trust them with `clara trust --yes`, and start the work again.',
        { commands: commands.map(({ kind, name, run }) => ({ kind, name, run })) },
      );
    }
    const router =
      board.config.router.command === null
        ? undefined
        : routerCommand(board.config.router.command, { cwd: options.root, env: options.env });

    const found = candidates(board, await listRuns());
    // With `once`, the tickets found the first time round are the only ones it works.
    firstFound ??= new Set(found.map(({ ticket }) => ticket.id));
    const most = options.maxParallel ?? board.config.conductor.max_parallel;
    for (const { ticket } of found) {
      if (stop.signal.aborted || going.size >= most) return;
      if (options.once === true && !firstFound.has(ticket.id)) continue;
      if (going.has(ticket.id)) continue;
      const aside = setAside.get(ticket.id);
      if (aside !== undefined && aside === stamp(ticket)) continue;
      setAside.delete(ticket.id);
      const on = unlanded(options.root, board, ticket);
      if (on.length > 0) {
        if (!waiting.has(ticket.id)) {
          waiting.add(ticket.id);
          notify({
            type: 'waiting',
            ticket: ticket.id,
            on,
            base: landingBranch(board.config.conductor, ticket),
          });
        }
        continue;
      }
      waiting.delete(ticket.id);

      let choice: RouteChoice;
      let limit: number;
      try {
        choice = await chooseAgent(board, ticket, {
          now: session.env.clock.now(),
          ...(router !== undefined && { router }),
        });
        const profile = agentProfile(board, choice.agent, adapters);
        inRuntime(ticket, profile, options.runtime ?? 'local');
        limit = profile.max_parallel;
      } catch (error) {
        if (!isClaraError(error)) throw error;
        skip(ticket.id, error);
        setAside.set(ticket.id, stamp(ticket));
        continue;
      }
      const missing = unavailable.get(choice.agent);
      if (missing !== undefined) {
        skip(ticket.id, missing);
        setAside.set(ticket.id, stamp(ticket));
        continue;
      }
      const busy = [...going.values()].filter((each) => each.agent === choice.agent).length;
      if (busy >= limit) continue;

      // The day's ceiling, measured afresh, with every run started so far.
      const day = dailySpend(
        store === undefined ? [] : await store.spending(),
        session.env.clock.now(),
        board.config.conductor.daily_budget_usd,
      );
      if (day.left < 0.01) {
        if (!paused) notify({ type: 'paused', day });
        paused = true;
        return;
      }
      if (paused) notify({ type: 'resumed' });
      paused = false;
      idle = false;
      await launch(ticket, choice);
    }
  };

  // Runs a crash left behind are closed first: their tickets are free to work again.
  await reconcile(session, {
    env: options.env,
    ...(options.host !== undefined && { host: options.host }),
  });

  for (;;) {
    const seen = ended;
    if (!stop.signal.aborted) await fill().catch(failed);
    // A run ended while the board was read, so what it unblocked was not in that reading.
    if (ended !== seen && !stop.signal.aborted) continue;
    if (going.size === 0) {
      if (stop.signal.aborted || options.watch !== true) break;
      if (!idle && !paused) notify({ type: 'idle' });
      idle = true;
      await nap(pollMs);
      continue;
    }
    // Wait for a run to end, which may unblock others; with --watch, look again meanwhile.
    await nap(options.watch === true ? pollMs : null);
  }

  options.signal?.removeEventListener('abort', stopAll);
  if (failure !== undefined) throw failure;
  result.paused = paused;
  result.stopped = options.signal?.aborted === true;
  return result;
}
