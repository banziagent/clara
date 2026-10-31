/**
 * Dispatch end to end (D8, D-103): the fake agent of E1 behind the real Claude Code adapter, in
 * a real worktree of a real repository, working the board through a real `clara mcp`, with the
 * board's checks as the gate. One test per way a run can go, and every run ends with exactly
 * one `run_finished`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentAdapter } from '../../library/conductor/adapter.js';
import { claudeAdapter } from '../../library/conductor/adapters/claude.js';
import {
  type DispatchNotice,
  type DispatchOptions,
  dispatch,
  scratchFolder,
} from '../../library/conductor/dispatch.js';
import { runStore } from '../../library/conductor/runs.js';
import { commandsToTrust, trustStore } from '../../library/conductor/trust.js';
import { systemEnv } from '../../library/env.js';
import { isClaraError } from '../../library/errors.js';
import { loadLog } from '../../library/log/log.js';
import type { RunRecord } from '../../library/model/run.js';
import type { Event, Ticket } from '../../library/model/types.js';
import { execute, type Session } from '../../library/ops/engine.js';
import { loadBoard } from '../../library/ops/load.js';
import { ticketAnswer, ticketRequestChanges } from '../../library/ops/workflow.js';
import { diskLocalStore, diskStorage } from '../../library/storage/fs.js';
import { claraMcpFromSource, type FakeAgentMode, fakeClaude } from '../helpers/agents.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

/** The person the CLI session acts as, who dispatches too. */
const BY = 'ada-lovelace';
const AGENT = 'agent:claude';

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

interface Repo {
  s: CliSession;
  root: string;
  home: string;
  session: Session;
  log: string;
  notices: DispatchNotice[];
  /** Dispatches APP-1 (or another ticket) with the fake agent in `mode`. */
  start(mode: FakeAgentMode, change?: Partial<DispatchOptions>): Promise<RunRecord>;
  refusal(mode: FakeAgentMode, change?: Partial<DispatchOptions>): Promise<string>;
  ticket(id?: string): Promise<Ticket>;
  events(kind?: string): Promise<Event[]>;
  runs(): Promise<RunRecord[]>;
  calls(): { call: number; prompt: string; argv: string[] }[];
  trust(): Promise<void>;
}

interface RepoOptions {
  config?: Record<string, unknown>;
  /** False leaves the board's commands untrusted. */
  trusted?: boolean;
  checks?: boolean;
}

async function repo(options: RepoOptions = {}): Promise<Repo> {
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
    const config = (await loadBoard(session.storage)).config;
    const commands = commandsToTrust(config);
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

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** Waits for the run to reach a notice of the type given, and returns the run's id. */
async function waitFor(r: Repo, type: DispatchNotice['type']): Promise<string> {
  for (;;) {
    const run = r.notices.find((notice) => notice.type === 'run');
    if (run?.type === 'run' && r.notices.some((notice) => notice.type === type)) return run.run.id;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Every run on the board has exactly one `run_finished`, and it matches the run's record. */
async function endsOnce(r: Repo, run: RunRecord): Promise<Event['data']> {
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

describe('dispatch', { timeout: 120_000 }, () => {
  it('takes a ticket from todo to review: claim, worktree, agent, checks, hand-in', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const run = await r.start('succeed');

    expect(run).toMatchObject({
      state: 'finished',
      outcome: 'review',
      reason: null,
      agent: 'claude',
      adapter: 'claude',
      by: BY,
      branch: 'clara/APP-1-store-the-sign-in-tokens',
      base: 'main',
      usage: { cost_usd: 0.06, turns: 6 },
      session_cost_usd: 0.06,
    });
    expect(run.session).toMatch(/^[0-9a-f-]{36}$/);
    expect(run.attempts).toHaveLength(1);
    const [attempt] = run.attempts;
    expect(attempt).toMatchObject({ n: 1, why: 'start', exit_code: 0, cost_usd: 0.06 });
    expect(attempt?.commit).toBe(git(run.worktree, 'rev-parse', 'HEAD'));
    expect(attempt?.gates).toMatchObject([{ name: 'test', passed: true, exit_code: 0 }]);

    // The work is on the run's branch, in a worktree; the person's checkout is untouched.
    expect(git(run.worktree, 'log', '-1', '--format=%s')).toBe('APP-1: done in call 1');
    expect(git(r.root, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(existsSync(join(r.root, 'work'))).toBe(false);

    const ticket = await r.ticket();
    expect(ticket).toMatchObject({
      status: 'in_review',
      assignee: AGENT,
      branch: run.branch,
    });
    const [completed] = await r.events('completed');
    expect(completed?.data).toMatchObject({
      commit: attempt?.commit,
      summary: 'Wrote work/APP-1.txt and committed it.',
    });
    // The board tells the story in order, with the agent's own steps as the agent.
    const story = (await r.events())
      .filter((event) => event.ticket === 'APP-1')
      .map((event) => `${event.kind} ${event.actor}`);
    expect(story).toEqual([
      `created ${BY}`,
      `run_started ${BY}`,
      `claimed ${AGENT}`,
      `checkpointed ${AGENT}`,
      `verified ${AGENT}`,
      `completed ${AGENT}`,
      `run_finished ${BY}`,
    ]);
    const [started] = await r.events('run_started');
    expect(started?.data).toEqual({
      run: run.id,
      agent: AGENT,
      adapter: 'claude',
      branch: run.branch,
    });
    await endsOnce(r, run);

    // The agent was told the rules and given the ticket, fenced; its files are gone.
    const [call] = r.calls();
    expect(call?.prompt).toContain('Work on APP-1.');
    expect(call?.prompt).toContain('Store the sign-in tokens');
    expect(call?.prompt).toContain(run.branch);
    const scratch = scratchFolder(r.home, r.root, run.session as string);
    expect(readdirSync(scratch).filter((name) => !name.startsWith('fake-agent-'))).toEqual([]);
    // What it said is kept, masked, on this machine.
    const store = runStore(r.session.local as NonNullable<Session['local']>);
    const events = await store.events(run.id);
    expect(events.map((line) => line.event.type)).toContain('result');
    expect(r.notices.map((notice) => notice.type)).toEqual(
      expect.arrayContaining(['run', 'attempt', 'agent', 'checks', 'check', 'finished']),
    );
    expect(r.notices[0]).toMatchObject({ type: 'run', via: 'rule', resumes: false });
  });

  it('resumes the same session with what failed, and hands in the fix', async () => {
    const r = await repo();
    await r.s.ok(['assign', 'APP-1', AGENT]);
    const run = await r.start('fix');
    expect(run.outcome).toBe('review');
    expect(run.attempts.map((attempt) => [attempt.why, attempt.gates[0]?.passed])).toEqual([
      ['start', false],
      ['checks', true],
    ]);
    expect(run.attempts[0]?.gates[0]?.tail).toContain('is broken');
    // The session's spend is counted once: 0.06 for each call, not 0.06 then 0.12.
    expect(run.usage.cost_usd).toBe(0.12);
    expect(run.attempts.map((attempt) => attempt.cost_usd)).toEqual([0.06, 0.06]);
    const calls = r.calls();
    expect(calls.map((call) => call.argv.includes('--resume'))).toEqual([false, true]);
    expect(calls[1]?.prompt).toContain('The checks failed on your last commit');
    expect(calls[1]?.prompt).toContain('is broken');
    expect(r.notices[0]).toMatchObject({ type: 'run', via: 'assignee' });
    expect((await r.ticket()).status).toBe('in_review');
    await endsOnce(r, run);
  });

  it('blocks the ticket with the reason when the checks still fail after the last attempt', async () => {
    const r = await repo({
      config: { routing: [{ agent: 'claude' }], 'conductor.max_attempts': 3 },
    });
    const run = await r.start('fail');
    expect(run.outcome).toBe('blocked');
    expect(run.attempts).toHaveLength(3);
    expect(run.reason).toContain('The checks still failed after 3 attempts: test');
    const ticket = await r.ticket();
    expect(ticket.status).toBe('blocked');
    expect(ticket.blocked_reason).toContain('The checks still failed after 3 attempts');
    expect(ticket.blocked_question).toContain('Answer with what agent:claude should try next');
    await endsOnce(r, run);
  });

  it('ends the run when the agent blocks, and resumes its session with the answer', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const first = await r.start('block');
    expect(first.outcome).toBe('blocked');
    expect(first.reason).toBe('The ticket does not say which store to use.');
    expect(first.attempts).toHaveLength(1);
    expect((await r.ticket()).status).toBe('blocked');
    await endsOnce(r, first);

    // Blocked, the ticket waits for a person; it is not started again until answered.
    expect(await r.refusal('block')).toBe('CLAIM_STATUS');

    await execute(ticketAnswer, r.session, BY, { id: 'APP-1', answer: 'The session store.' });
    const second = await r.start('block');
    expect(second.outcome).toBe('review');
    expect(second.session).toBe(first.session);
    expect(second.attempts[0]?.why).toBe('answer');
    const [, resumed] = r.calls();
    expect(resumed?.argv).toContain('--resume');
    expect(resumed?.prompt).toContain('Your question on APP-1 was answered.');
    expect(resumed?.prompt).toContain('The session store.');
    // The spend before the block is not counted again.
    expect(second.usage.cost_usd).toBe(0.06);
    const [, again] = await r.events('run_started');
    expect(again?.data).toMatchObject({ run: second.id, resumes: true });
    await endsOnce(r, second);
    expect((await r.ticket()).status).toBe('in_review');
  });

  it('starts a new session, given the whole ticket, when the agent no longer has the old one', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const first = await r.start('block');
    expect(first.outcome).toBe('blocked');
    // The agent's own record of the session is gone, as after a cleanup or on another machine.
    const scratch = scratchFolder(r.home, r.root, first.session as string);
    for (const name of readdirSync(scratch)) rmSync(join(scratch, name));
    await execute(ticketAnswer, r.session, BY, { id: 'APP-1', answer: 'The session store.' });

    const second = await r.start('succeed');
    expect(second.outcome).toBe('review');
    expect(second.session).not.toBe(first.session);
    expect(second.attempts).toHaveLength(1);
    expect(r.notices.some((notice) => notice.type === 'new_session')).toBe(true);
    const fresh = r.calls().at(-1);
    expect(fresh?.argv).not.toContain('--resume');
    expect(fresh?.prompt).toContain('Carry on with APP-1');
    expect(fresh?.prompt).toContain('The session store.');
    await endsOnce(r, second);
  });

  it('resumes after a request for changes with the review note', async () => {
    const r = await repo({ checks: false, config: { routing: [{ agent: 'claude' }] } });
    const first = await r.start('succeed');
    expect(first.outcome).toBe('review');
    // Without checks there are no gates: the work is handed in as it is.
    expect(first.attempts[0]?.gates).toEqual([]);
    await execute(ticketRequestChanges, r.session, BY, {
      id: 'APP-1',
      note: 'Store them hashed, please.',
    });
    const second = await r.start('succeed');
    expect(second.outcome).toBe('review');
    expect(second.attempts[0]?.why).toBe('changes');
    expect(r.calls()[1]?.prompt).toContain('Store them hashed, please.');
    await endsOnce(r, second);
  });

  it('records a denied permission, and the work still goes through', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const run = await r.start('permission');
    expect(run.outcome).toBe('review');
    const store = runStore(r.session.local as NonNullable<Session['local']>);
    const types = (await store.events(run.id)).map((line) => line.event.type);
    expect(types).toContain('permission_denied');
    await endsOnce(r, run);
  });

  it('stops an agent at the time limit with SIGINT, and blocks the ticket with the reason', async () => {
    const r = await repo({
      config: { routing: [{ agent: 'claude' }], 'conductor.max_minutes': 0.05 },
    });
    const began = Date.now();
    const run = await r.start('hang');
    expect(Date.now() - began).toBeLessThan(30_000);
    expect(run.outcome).toBe('limit');
    expect(run.reason).toContain('time limit of 0.05 minutes');
    const ticket = await r.ticket();
    expect(ticket.status).toBe('blocked');
    expect(ticket.blocked_question).toContain('with a fresh set of limits');
    await endsOnce(r, run);
  });

  it('terminates an agent that ignores the interrupt', async () => {
    const r = await repo({
      config: { routing: [{ agent: 'claude' }], 'conductor.max_minutes': 0.05 },
    });
    const run = await r.start('stubborn', { graceMs: 300 });
    expect(run.outcome).toBe('limit');
    // It ended on a signal, not by itself.
    expect(run.attempts[0]?.exit_code).toBeNull();
    await endsOnce(r, run);
  });

  it('blocks the ticket with what the agent printed when it crashes', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const run = await r.start('crash');
    expect(run.outcome).toBe('crashed');
    expect(run.attempts[0]?.exit_code).toBe(1);
    expect(run.reason).toContain('exit code 1');
    expect(run.reason).toContain('crashed on purpose');
    expect((await r.ticket()).blocked_reason).toContain('crashed on purpose');
    await endsOnce(r, run);
  });

  it('ends the run at the spend limit and at the turn limit', async () => {
    const budget = await repo({
      config: { routing: [{ agent: 'claude' }], 'conductor.max_budget_usd': 0.1 },
    });
    const spent = await budget.start('budget');
    expect(spent.outcome).toBe('limit');
    expect(spent.reason).toContain('spend limit of $0.1');
    expect(spent.usage.cost_usd).toBeGreaterThan(0.1);
    expect(budget.calls()[0]?.argv).toEqual(expect.arrayContaining(['--max-budget-usd', '0.1']));
    expect((await budget.ticket()).status).toBe('blocked');
    await endsOnce(budget, spent);

    const turns = await repo({
      config: { routing: [{ agent: 'claude' }], 'conductor.max_turns': 9 },
    });
    const used = await turns.start('turns');
    expect(used.outcome).toBe('limit');
    expect(used.reason).toContain('turn limit of 9');
    expect(turns.calls()[0]?.argv).toEqual(expect.arrayContaining(['--max-turns', '9']));
    await endsOnce(turns, used);
  });

  it('fails a run whose agent committed nothing', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const run = await r.start('idle');
    expect(run.outcome).toBe('failed');
    expect(run.reason).toContain('without committing anything');
    expect((await r.ticket()).status).toBe('blocked');
    await endsOnce(r, run);
  });

  it('refuses with AGENT_UNAVAILABLE when the agent is not installed, and gives the ticket back', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const missing: AgentAdapter = claudeAdapter({ command: join(r.home, 'no-such-claude') });
    expect(await r.refusal('succeed', { adapters: [missing] })).toBe('AGENT_UNAVAILABLE');
    const [run] = await r.runs();
    expect(run?.outcome).toBe('failed');
    expect(run?.reason).toContain('was not found');
    const ticket = await r.ticket();
    expect(ticket.status).toBe('todo');
    expect(ticket.assignee).toBeUndefined();
    await endsOnce(r, run as RunRecord);
  });

  it('stops at a request from another terminal, interrupting the agent first', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const store = runStore(r.session.local as NonNullable<Session['local']>);
    const going = r.start('hang', { stopPollMs: 50 });
    const run = await waitFor(r, 'agent');
    await store.requestStop(run, { by: 'grace-hopper', at: '2026-11-18T10:00:00Z' });
    const stopped = await going;
    expect(stopped.outcome).toBe('stopped');
    expect(stopped.reason).toBe('grace-hopper asked for the run to stop.');
    // The hanging agent ended on the interrupt, before anything harder was sent.
    expect(stopped.attempts[0]?.exit_code).not.toBe(0);
    expect(await store.stopRequest(run)).toBeUndefined();
    expect((await r.ticket()).status).toBe('in_progress');
    await endsOnce(r, stopped);
  });

  it('stops the checks going when stopped, and records no result for them', async () => {
    const hangs = `"${process.execPath}" -e "setInterval(() => {}, 1000)"`;
    const r = await repo({
      config: { routing: [{ agent: 'claude' }], checks: [{ name: 'slow', run: hangs }] },
    });
    const controller = new AbortController();
    const going = r.start('succeed', { signal: controller.signal });
    await waitFor(r, 'checks');
    controller.abort();
    const stopped = await going;
    expect(stopped.outcome).toBe('stopped');
    expect(await r.events('verified')).toEqual([]);
    expect((await r.ticket()).status).toBe('in_progress');
    await endsOnce(r, stopped);
  });

  it('gives a ticket to one of two runs started at once', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const [first, second] = await Promise.allSettled([r.start('succeed'), r.start('succeed')]);
    const outcomes = [first, second].map((each) =>
      each.status === 'fulfilled'
        ? each.value.outcome
        : isClaraError(each.reason)
          ? each.reason.code
          : String(each.reason),
    );
    expect(outcomes.sort()).toEqual(['RUN_ACTIVE', 'review']);
    expect(r.calls()).toHaveLength(1);
  });

  it('caps a run at what the daily ceiling leaves, and starts none once it is spent', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    await r.s.ok(['add', 'Rotate the tokens']);
    await r.s.ok(['add', 'Expire old sessions']);
    const first = await r.start('succeed');
    const spent = first.usage.cost_usd;
    expect(spent).toBeGreaterThan(0);

    await r.s.ok(['config', 'conductor.daily_budget_usd', String(spent + 0.05)]);
    const capped = await r.start('succeed', { ticket: 'APP-2' });
    expect(capped.outcome).toBe('review');
    expect(capped.limits.max_budget_usd).toBe(0.05);
    expect(r.calls()[1]?.argv).toEqual(expect.arrayContaining(['--max-budget-usd', '0.05']));

    const total = Math.round((spent + capped.usage.cost_usd) * 100) / 100;
    await r.s.ok(['config', 'conductor.daily_budget_usd', String(total)]);
    let refusal: unknown;
    try {
      await r.start('succeed', { ticket: 'APP-3' });
    } catch (error) {
      refusal = error;
    }
    expect(isClaraError(refusal) && refusal.code).toBe('DAILY_LIMIT');
    const { message, hint } = refusal as { message: string; hint: string };
    expect(message).toContain(`the ceiling is $${total.toFixed(2)} a day`);
    expect(hint).toMatch(/New runs can start from \d{4}-\d\d-\d\dT[\d:]+Z/);
    expect(hint).toContain('conductor.daily_budget_usd');
    expect(r.calls()).toHaveLength(2);
    expect((await r.ticket('APP-3')).status).toBe('todo');
  });

  it('refuses to start an agent whose profile is open, and starts nothing', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    mkdirSync(join(r.root, '.clara', 'agents'), { recursive: true });
    writeFileSync(
      join(r.root, '.clara', 'agents', 'claude.md'),
      '---\nname: claude\nadapter: claude-code\npermissions: open\n---\n',
    );
    expect(await r.refusal('succeed')).toBe('PERSON_ONLY');
    expect(r.calls()).toEqual([]);
    expect(await r.events('run_started')).toEqual([]);
    expect((await r.ticket()).status).toBe('todo');
  });

  it('lets a trusted router choose the agent and model, and runs nothing untrusted', async () => {
    const script = join(tempDir(), 'route.mjs');
    writeFileSync(script, `console.log(JSON.stringify({ agent: 'claude', model: 'fake-large' }));`);
    const r = await repo({
      trusted: false,
      config: { 'router.command': `"${process.execPath}" "${script}"` },
    });
    expect(await r.refusal('succeed')).toBe('NOT_TRUSTED');
    expect(await r.events('run_started')).toEqual([]);
    expect((await r.ticket()).status).toBe('todo');

    await r.trust();
    const run = await r.start('succeed');
    expect(run).toMatchObject({ outcome: 'review', model: 'fake-large' });
    expect(r.notices[0]).toMatchObject({ type: 'run', via: 'router' });
    expect(r.calls()[0]?.argv).toEqual(expect.arrayContaining(['--model', 'fake-large']));
    await endsOnce(r, run);
  });

  it('refuses a second run of a ticket while one goes, and stops on abort', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const controller = new AbortController();
    const agentStarted = new Promise<void>((resolve) => {
      r.notices.push = (...items: DispatchNotice[]) => {
        if (items.some((item) => item.type === 'agent')) resolve();
        return Array.prototype.push.apply(r.notices, items);
      };
    });
    const going = r.start('hang', { signal: controller.signal });
    await agentStarted;
    expect(await r.refusal('succeed')).toBe('RUN_ACTIVE');
    controller.abort();
    const stopped = await going;
    expect(stopped.outcome).toBe('stopped');
    expect(stopped.reason).toBe(`${BY} stopped the run.`);
    // The ticket stays with the agent, in progress, to carry on later.
    expect(await r.ticket()).toMatchObject({ status: 'in_progress', assignee: AGENT });
    await endsOnce(r, stopped);

    const carried = await r.start('succeed');
    expect(carried.outcome).toBe('review');
    expect(carried.session).toBe(stopped.session);
    expect(r.calls()[1]?.prompt).toContain('Carry on with APP-1');
    await endsOnce(r, carried);
  });

  it('closes a run whose conductor died as crashed, on the board too, before starting', async () => {
    const r = await repo({ config: { routing: [{ agent: 'claude' }] } });
    await r.s.ok(['add', 'Rotate the tokens']);
    const done = await r.start('succeed');
    const store = runStore(r.session.local as NonNullable<Session['local']>);
    const orphan: RunRecord = {
      ...done,
      id: r.session.env.ids.event(),
      state: 'running',
      outcome: null,
      ended: null,
      host: 'dispatch-test',
      conductor_pid: 2_147_483_000,
    };
    await store.save(orphan);
    const next = await r.start('succeed', { ticket: 'APP-2', host: 'dispatch-test' });
    expect(next.outcome).toBe('review');
    const closed = (await store.get(orphan.id)) as RunRecord;
    expect(closed).toMatchObject({ state: 'finished', outcome: 'crashed' });
    await endsOnce(r, closed);
  });

  it('fails without starting the agent when setup fails, and leaves the ticket in todo', async () => {
    const r = await repo({
      config: {
        routing: [{ agent: 'claude' }],
        'conductor.setup': [`"${process.execPath}" -e "process.exit(4)"`],
      },
    });
    const run = await r.start('succeed');
    expect(run.outcome).toBe('failed');
    expect(run.reason).toContain('exit 4');
    expect(run.attempts).toEqual([]);
    expect(r.calls()).toEqual([]);
    expect((await r.ticket()).status).toBe('todo');
    await endsOnce(r, run);
  });
});
