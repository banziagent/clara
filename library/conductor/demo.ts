/**
 * Demo 1 (A6, D-111): a living board, with no keys and no agent installed. `prepareDemo`
 * makes a small project's repository in the temporary folder and plans its first release on
 * a Clara board, from the template's script; `driveDemo` then works it with the real work
 * loop, whose agents are the scripted `demo` agent, while it plays the project's lead: it
 * answers the question an agent asks, approves the work in review, and merges it, as a
 * person would with `clara answer` and `clara approve`.
 *
 * Nothing here is faked but the agents' thinking. The runs, worktrees, checks, reviews,
 * merges and the board's history are the ones `clara work` makes, so what the demo shows is
 * what Clara does.
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isoDate, systemEnv } from '../env.js';
import { fail, isClaraError } from '../errors.js';
import { agentPath } from '../format/paths.js';
import { serializeAgent } from '../format/records.js';
import { defaultAgent } from '../model/defaults.js';
import type { Sprint, Ticket } from '../model/types.js';
import { execute, type Session } from '../ops/engine.js';
import { loadBoard } from '../ops/load.js';
import { configSet, projectInit } from '../ops/project.js';
import { sprintCreate, sprintStart } from '../ops/sprints.js';
import { ticketCreate } from '../ops/tickets.js';
import { ticketAnswer, ticketApprove, ticketMove } from '../ops/workflow.js';
import { diskLocalStore, diskStorage } from '../storage/fs.js';
import type { McpServerSpec } from './adapter.js';
import { DEMO_ADAPTER, demoAdapter } from './adapters/demo.js';
import { DEMO_PROJECT, DEMO_SCRIPT, type DemoScript, parseDemoScript } from './demo-script.js';
import { type CheckRun, runChecks } from './gates.js';
import { type Landed, land, planLanding } from './land.js';
import { commandsToTrust, trustStore } from './trust.js';
import { type WorkNotice, work } from './work.js';

/** A demo made and ready to work: a repository with a board, and a home of its own. */
export interface PreparedDemo {
  /** The temporary folder that holds everything, removed by `remove`. */
  dir: string;
  /** The project's repository, the board's root. */
  root: string;
  /** The demo's own CLARA_HOME: its trust, worktrees and scratch, apart from the person's. */
  home: string;
  script: DemoScript;
  session: Session;
  /** The lead, as the board names them: who answers, approves and merges. */
  lead: string;
  remove(): void;
}

/** What the demo's lead did, beside what the work loop says. */
export type DemoNotice =
  | { type: 'work'; notice: WorkNotice }
  | { type: 'answered'; ticket: string; answer: string }
  | { type: 'approved'; ticket: string }
  | { type: 'landed'; ticket: string; landed: Landed }
  /** Every scripted ticket is merged; the checks ran on the base branch. */
  | { type: 'finished'; checks: CheckRun[] };

export interface DriveOptions {
  /** The environment the runs see; the demo's home is set in it. */
  env: Record<string, string | undefined>;
  /** The template's folder: where the agents find their script. */
  template: string;
  /** How to start the scripted agent. */
  agent: { command: string; args: readonly string[] };
  /** How to start Clara's MCP server for the agents. */
  mcp: (env: Record<string, string>) => McpServerSpec;
  /** Milliseconds each step of an agent takes, so a person can watch. 0 in a test. */
  pace: number;
  /** Milliseconds the lead takes before answering or approving, as a person reading would. */
  pause: number;
  /** How often the lead looks at the board, and the loop looks for work. Default 250 ms. */
  pollMs?: number;
  /** Fails with DEMO_STUCK when the scripted work is not all merged by then. */
  timeoutMs?: number;
  /** Stops the demo, as Ctrl-C does. */
  signal?: AbortSignal;
  onNotice?: (notice: DemoNotice) => void;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const DAY_MS = 86_400_000;

/** The tickets the demo's agents work: those it has a script for. */
function scripted(script: DemoScript): string[] {
  return script.tickets.filter((ticket) => ticket.script !== undefined).map((ticket) => ticket.id);
}

/**
 * Makes the demo's repository in the temporary folder: the project as its lead left it, then
 * a board planned on top, committed, with the board's checks trusted in the demo's own home.
 * Nothing outside the temporary folder is read or written but the template.
 */
export async function prepareDemo(template: string): Promise<PreparedDemo> {
  const script = parseDemoScript(readFileSync(join(template, DEMO_SCRIPT), 'utf8'));
  // The real path: on macOS the temporary folder is reached through a link.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'clara-demo-')));
  const remove = () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  try {
    const root = join(dir, script.board.name.toLowerCase());
    const home = join(dir, 'home');
    const hooks = join(dir, 'no-hooks');
    mkdirSync(home);
    mkdirSync(hooks);
    cpSync(join(template, DEMO_PROJECT), root, { recursive: true });

    const { lead } = script.board;
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.name', script.board.git.name);
    git(root, 'config', 'user.email', script.board.git.email);
    // The person's own git settings stay theirs: no signing key is asked for, and no hook of
    // theirs runs in a repository they never made.
    git(root, 'config', 'commit.gpgsign', 'false');
    git(root, 'config', 'core.hooksPath', hooks);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', script.board.first_commit);

    const session: Session = {
      storage: diskStorage(join(root, '.clara')),
      local: diskLocalStore(join(root, '.clara')),
      env: systemEnv(),
    };
    await execute(projectInit, session, lead, {
      key: script.board.key,
      name: script.board.name,
      people: [lead],
      checks: script.board.checks,
    });
    for (const [key, value] of Object.entries(script.board.settings)) {
      await execute(configSet, session, lead, { key, value });
    }
    mkdirSync(join(root, '.clara', 'agents'), { recursive: true });
    for (const name of script.agents) {
      writeFileSync(
        join(root, '.clara', agentPath(name)),
        serializeAgent(defaultAgent(name, DEMO_ADAPTER)),
      );
    }
    // The release is a sprint from today, so the sprint and the graph show the work as it lands.
    const today = new Date();
    const planned = await execute(sprintCreate, session, lead, {
      name: script.board.sprint.name,
      goal: script.board.sprint.goal,
      start: isoDate(today),
      end: isoDate(new Date(today.getTime() + (script.board.sprint.days - 1) * DAY_MS)),
    });
    const sprint = (planned.value as { sprint: Sprint }).sprint.id;
    for (const ticket of script.tickets) {
      const created = await execute(ticketCreate, session, lead, {
        title: ticket.title,
        type: ticket.type,
        priority: ticket.priority,
        status: ticket.status === 'backlog' ? 'backlog' : 'todo',
        labels: ticket.labels,
        ...(ticket.assignee !== undefined && { assignee: ticket.assignee }),
        depends_on: ticket.depends_on,
        description: ticket.description,
        criteria: ticket.criteria,
        ...(ticket.status === 'todo' && { sprint }),
      });
      const id = (created.value as { ticket: Ticket }).ticket.id;
      if (id !== ticket.id) {
        throw new Error(`The demo created ${id} where its script expects ${ticket.id}.`);
      }
      if (ticket.status === 'done') {
        await execute(ticketMove, session, lead, { id, to: 'done' });
      }
    }
    await execute(sprintStart, session, lead, { id: sprint });
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', script.board.board_commit);

    const board = await loadBoard(session.storage);
    trustStore(home).grant(root, commandsToTrust(board.config, board.agents.values()), new Date());
    return { dir, root, home, script, session, lead, remove };
  } catch (error) {
    remove();
    throw error;
  }
}

/**
 * Works the demo's board until every scripted ticket is merged, playing its lead: a question
 * is answered, and work in review approved and merged, once the lead has had `pause` to read
 * it. Then the board's checks run on the base branch, which holds all the work.
 */
export async function driveDemo(demo: PreparedDemo, options: DriveOptions): Promise<CheckRun[]> {
  const { session, script, lead, root, home } = demo;
  const env = { ...options.env, CLARA_HOME: home };
  const pollMs = options.pollMs ?? 250;
  const notify = (notice: DemoNotice) => options.onNotice?.(notice);
  const wanted = scripted(script);
  const answers = new Map(
    script.tickets.flatMap((ticket) =>
      ticket.script?.answer === undefined ? [] : [[ticket.id, ticket.script.answer] as const],
    ),
  );

  const stop = new AbortController();
  const onAbort = () => stop.abort();
  if (options.signal?.aborted === true) stop.abort();
  else options.signal?.addEventListener('abort', onAbort, { once: true });
  /** The tickets whose turn the loop is taking: the lead leaves them be. */
  const going = new Set<string>();
  const landed = new Set<string>();
  /** When the lead first saw each ticket as it is now, so they take `pause` to read it. */
  const seen = new Map<string, number>();
  let failure: unknown;

  const loop = work({
    root,
    home,
    session,
    env,
    adapters: [
      demoAdapter({ agent: options.agent, template: options.template, pace: options.pace }),
    ],
    mcp: (agentEnv) => options.mcp({ ...agentEnv, CLARA_HOME: home }),
    by: lead,
    watch: true,
    pollMs,
    signal: stop.signal,
    onNotice(notice) {
      if (notice.type === 'run') going.add(notice.ticket);
      if (notice.type === 'ended') going.delete(notice.ticket);
      notify({ type: 'work', notice });
    },
  }).catch((error: unknown) => {
    failure = error;
    stop.abort();
  });

  const landing = { root, home, session, env, by: lead };
  // A person on the board's page is the lead too, and may answer or approve first.
  const act = async (ticket: Ticket) => {
    const id = ticket.id;
    if (ticket.status === 'blocked') {
      const answer = answers.get(id);
      if (answer === undefined) return;
      await execute(ticketAnswer, session, lead, { id, answer });
      notify({ type: 'answered', ticket: id, answer });
    } else if (ticket.status === 'in_review' || ticket.status === 'done') {
      // Done and not landed: approved on the page, which does not land work yet.
      const plan = await planLanding({ ...landing, ticket: id });
      if (ticket.status === 'in_review') {
        await execute(ticketApprove, session, lead, { id });
        notify({ type: 'approved', ticket: id });
      }
      const done = await land({ ...landing, ticket: id }, plan);
      landed.add(id);
      notify({ type: 'landed', ticket: id, landed: done });
    }
  };
  /** The page got there between the lead's look and its act: the next look sees what it did. */
  const beaten = (error: unknown) => {
    if (isClaraError(error) && (error.code === 'ANSWER_STATUS' || error.code === 'APPROVE_STATUS'))
      return;
    throw error;
  };

  const deadline = options.timeoutMs === undefined ? undefined : Date.now() + options.timeoutMs;
  try {
    while (!stop.signal.aborted) {
      const board = await loadBoard(session.storage);
      if (wanted.every((id) => landed.has(id))) break;
      if (deadline !== undefined && Date.now() > deadline) {
        const where = wanted
          .filter((id) => !landed.has(id))
          .map((id) => `${id} is ${board.tickets.get(id)?.status ?? 'missing'}`);
        throw fail(
          'DEMO_STUCK',
          `The demo did not finish in ${Math.round((options.timeoutMs ?? 0) / 1000)} s: ${where.join(', ')}.`,
          'Run it again with --keep, which keeps its folder and says how to look at its runs.',
          { tickets: where },
        );
      }
      const now = Date.now();
      for (const id of wanted) {
        const ticket = board.tickets.get(id);
        if (ticket === undefined || going.has(id) || landed.has(id)) continue;
        const key = `${id}:${ticket.status}`;
        const since = seen.get(key) ?? now;
        seen.set(key, since);
        // Work approved on the page has been read already: it is merged at once.
        if (ticket.status === 'done' || now - since >= options.pause) {
          await act(ticket).catch(beaten);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  } finally {
    stop.abort();
    options.signal?.removeEventListener('abort', onAbort);
    await loop;
  }
  if (failure !== undefined) throw failure;
  if (options.signal?.aborted === true) return [];

  const board = await loadBoard(session.storage);
  const checks = await runChecks(board.config.checks, { cwd: root, env });
  notify({ type: 'finished', checks });
  return checks;
}

/** Whether an error is one the demo raised for being stuck. */
export function isDemoStuck(error: unknown): boolean {
  return isClaraError(error) && error.code === 'DEMO_STUCK';
}
