/**
 * A real repository with a board, to dispatch the fake agent of E1 on (D8): the board's checks,
 * trust, the run store and the agent's own log, as dispatch.test.ts and review-agent.test.ts
 * use them.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import {
  type DispatchNotice,
  type DispatchOptions,
  type DispatchResult,
  dispatch,
} from '../../library/conductor/dispatch.js';
import { runStore } from '../../library/conductor/runs.js';
import { commandsToTrust, trustStore } from '../../library/conductor/trust.js';
import { systemEnv } from '../../library/env.js';
import { isClaraError } from '../../library/errors.js';
import { loadLog } from '../../library/log/log.js';
import type { RunRecord } from '../../library/model/run.js';
import type { Event, Ticket } from '../../library/model/types.js';
import type { Session } from '../../library/ops/engine.js';
import { loadBoard } from '../../library/ops/load.js';
import { diskLocalStore, diskStorage } from '../../library/storage/fs.js';
import { claraMcpFromSource, type FakeAgentMode, fakeClaude } from './agents.js';
import { type CliSession, cliSession } from './cli.js';
import { tempDir } from './tmp.js';

/** The person the CLI session acts as, who dispatches too. */
export const BY = 'ada-lovelace';
export const AGENT = 'agent:claude';

/** The repository's check: work the fake agent marks "broken" fails it. */
const CHECK = `import { readFileSync } from 'node:fs';
const file = 'work/' + process.env.CLARA_TICKET + '.txt';
const text = readFileSync(file, 'utf8');
if (text.includes('broken')) {
  console.error(file + ' is broken: expected the work, found "broken"');
  process.exit(1);
}
console.log('1 passed');
`;

export interface Repo {
  s: CliSession;
  root: string;
  home: string;
  session: Session;
  log: string;
  notices: DispatchNotice[];
  /** Dispatches APP-1 (or another ticket) with the fake agent in `mode`. */
  start(mode: FakeAgentMode, change?: Partial<DispatchOptions>): Promise<RunRecord>;
  /** The same, with all the dispatch gives back: the ticket, and the review after the run. */
  dispatched(mode: FakeAgentMode, change?: Partial<DispatchOptions>): Promise<DispatchResult>;
  refusal(mode: FakeAgentMode, change?: Partial<DispatchOptions>): Promise<string>;
  ticket(id?: string): Promise<Ticket>;
  events(kind?: string): Promise<Event[]>;
  runs(): Promise<RunRecord[]>;
  calls(): { call: number; prompt: string; argv: string[]; instructions: string | null }[];
  trust(): Promise<void>;
}

export interface RepoOptions {
  config?: Record<string, unknown>;
  /** False leaves the board's commands untrusted. */
  trusted?: boolean;
  checks?: boolean;
}

export async function repo(options: RepoOptions = {}): Promise<Repo> {
  const s = cliSession({ git: true });
  writeFileSync(join(s.dir, 'check.mjs'), CHECK);
  s.git('add', 'check.mjs');
  s.git('commit', '-q', '-m', 'the check');
  await s.ok(['init', '--yes', '--key', 'APP']);
  if (options.checks !== false) {
    await s.ok([
      'config',
      'checks',
      JSON.stringify([{ name: 'test', run: `"${process.execPath}" check.mjs` }]),
    ]);
  }
  for (const [key, value] of Object.entries(options.config ?? {})) {
    await s.ok(['config', key, JSON.stringify(value)]);
  }
  await s.ok(['add', 'Store the sign-in tokens']);

  const home = tempDir('clara-dispatch-');
  const dir = join(s.dir, '.clara');
  const session: Session = {
    storage: diskStorage(dir),
    local: diskLocalStore(dir),
    env: systemEnv(),
  };
  const log = join(home, 'fake-agent.jsonl');
  const notices: DispatchNotice[] = [];

  const trust = async () => {
    const loaded = await loadBoard(session.storage);
    const commands = commandsToTrust(loaded.config, loaded.agents.values());
    if (commands.length > 0) trustStore(home).grant(s.dir, commands, new Date());
  };
  if (options.trusted !== false) await trust();

  const optionsFor = (
    mode: FakeAgentMode,
    change: Partial<DispatchOptions> = {},
  ): DispatchOptions => ({
    root: s.dir,
    home,
    session,
    env: { ...process.env, FAKE_AGENT_MODE: mode, FAKE_AGENT_LOG: log },
    adapters: [fakeClaude()],
    mcp: (env) => claraMcpFromSource(env),
    by: BY,
    ticket: 'APP-1',
    onNotice: (notice) => notices.push(notice),
    graceMs: 500,
    ...change,
  });

  return {
    s,
    root: s.dir,
    home,
    session,
    log,
    notices,
    async start(mode, change) {
      return (await dispatch(optionsFor(mode, change))).run;
    },
    dispatched(mode, change) {
      return dispatch(optionsFor(mode, change));
    },
    async refusal(mode, change) {
      try {
        await dispatch(optionsFor(mode, change));
      } catch (error) {
        if (isClaraError(error)) return error.code;
        throw error;
      }
      throw new Error('expected the dispatch to be refused');
    },
    async ticket(id = 'APP-1') {
      const board = await loadBoard(session.storage);
      return (board.tickets.get(id) ?? board.archived.get(id)) as Ticket;
    },
    async events(kind) {
      const { events } = await loadLog(session.storage);
      return kind === undefined ? events : events.filter((event) => event.kind === kind);
    },
    async runs() {
      return (await runStore(session.local as NonNullable<Session['local']>).list()).runs;
    },
    calls() {
      if (!existsSync(log)) return [];
      return readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
    },
    trust,
  };
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** Waits for the run to reach a notice of the type given, and returns the run's id. */
export async function waitFor(r: Repo, type: DispatchNotice['type']): Promise<string> {
  for (;;) {
    const run = r.notices.find((notice) => notice.type === 'run');
    if (run?.type === 'run' && r.notices.some((notice) => notice.type === type)) return run.run.id;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Every run on the board has exactly one `run_finished`, and it matches the run's record. */
export async function endsOnce(r: Repo, run: RunRecord): Promise<Event['data']> {
  const finished = (await r.events('run_finished')).filter((event) => event.data?.run === run.id);
  expect(finished).toHaveLength(1);
  const data = finished[0]?.data as Record<string, unknown>;
  expect(data).toMatchObject({
    run: run.id,
    agent: `agent:${run.agent}`,
    outcome: run.outcome,
    attempts: run.attempts.length,
    cost_usd: Math.round(run.usage.cost_usd * 10_000) / 10_000,
  });
  expect(Number.isInteger(data.duration_s)).toBe(true);
  expect(finished[0]?.actor).toBe(BY);
  return data;
}
