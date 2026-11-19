/**
 * The run store: records, events and raw logs in `.clara/.local/runs/`, masked before they
 * are stored (D15), and the runs a crash left behind, closed the next time runs start.
 */
import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { processAlive } from '../../../library/conductor/process.js';
import { dailySpend, MAX_LINE, reconcileRuns, runStore } from '../../../library/conductor/runs.js';
import { type PlanRunRecord, type RunRecord, runKeys } from '../../../library/model/run.js';
import { memoryLocalStore } from '../../../library/storage/memory.js';

const RUN = '01J9ZK3V0QF3M7S9W2X4Y6Z8A0';
const LATER = '01J9ZK3V0QF3M7S9W2X4Y6Z8B0';
const SECRET = 'sk-test-0123456789abcdefghij';
const ENV = { DEPLOY_TOKEN: SECRET, HOME: '/home/dev' };
const NOW = new Date('2026-11-18T10:00:00.400Z');

/** A plan run (D-120): no ticket, no worktree, the plan it proposed once it has. */
function planRecord(change: Partial<PlanRunRecord> = {}): PlanRunRecord {
  return {
    v: 1,
    id: LATER,
    purpose: 'plan',
    update: false,
    agent: 'claude',
    adapter: 'claude',
    model: null,
    by: 'sherwin',
    session: null,
    state: 'running',
    outcome: null,
    reason: null,
    plan: null,
    started: '2026-11-18T09:30:00Z',
    ended: null,
    host: 'laptop',
    conductor_pid: 4242,
    agent_pid: 4244,
    usage: { cost_usd: 0.4, input_tokens: 900, output_tokens: 300, turns: 4 },
    limits: { max_minutes: 15, max_turns: 30, max_budget_usd: 2 },
    events: 0,
    ...change,
  };
}

function record(change: Partial<RunRecord> = {}): RunRecord {
  return {
    v: 1,
    id: RUN,
    purpose: 'work',
    ticket: 'APP-1',
    agent: 'claude',
    adapter: 'claude',
    model: null,
    permissions: 'guarded',
    by: 'sherwin',
    branch: 'clara/APP-1-store-the-sign-in-tokens',
    base: 'main',
    worktree: '/home/dev/.clara-pm/worktrees/app-0123456789/APP-1',
    session: null,
    state: 'running',
    outcome: null,
    reason: null,
    started: '2026-11-18T09:00:00Z',
    ended: null,
    host: 'laptop',
    conductor_pid: 4242,
    agent_pid: 4243,
    attempts: [
      {
        n: 1,
        why: 'start',
        started: '2026-11-18T09:00:00Z',
        ended: '2026-11-18T09:05:00Z',
        exit_code: 0,
        commit: '3f2a9c1',
        gates: [],
        cost_usd: 0.2,
      },
      {
        n: 2,
        why: 'checks',
        started: '2026-11-18T09:05:01Z',
        ended: null,
        exit_code: null,
        commit: null,
        gates: [],
        cost_usd: 0,
      },
    ],
    usage: { cost_usd: 0.2, input_tokens: 100, output_tokens: 10, turns: 2 },
    session_cost_usd: 0.2,
    limits: { max_minutes: 45, max_turns: 60, max_budget_usd: 5 },
    events: 0,
    ...change,
  };
}

describe('run records', () => {
  it('are saved and read back by id', async () => {
    const store = runStore(memoryLocalStore());
    expect(await store.get(RUN)).toBeUndefined();
    await store.save(record());
    expect(await store.get(RUN)).toEqual(record());
  });

  it('refuse to store a record that is not valid', async () => {
    const local = memoryLocalStore();
    const store = runStore(local);
    await expect(store.save(record({ ticket: 'not a ticket' }))).rejects.toThrow();
    expect(await local.keys('runs')).toEqual([]);
  });

  it('are listed newest first, with the ones that cannot be read named apart', async () => {
    const local = memoryLocalStore();
    const store = runStore(local);
    await store.save(record());
    await store.save(record({ id: LATER }));
    await local.set('runs/01J9ZK3V0QF3M7S9W2X4Y6Z8C0.json', '{ not json');
    // A record stored under another run's name is not trusted to be either.
    await local.set(
      'runs/01J9ZK3V0QF3M7S9W2X4Y6Z8D0.json',
      JSON.stringify(record({ id: '01J9ZK3V0QF3M7S9W2X4Y6Z8E0' })),
    );
    await store.addEvent(RUN, 1, { type: 'text', text: 'hello' }, NOW);

    const listed = await store.list();
    expect(listed.runs.map((run) => run.id)).toEqual([LATER, RUN]);
    expect(listed.unreadable).toEqual([
      'runs/01J9ZK3V0QF3M7S9W2X4Y6Z8C0.json',
      'runs/01J9ZK3V0QF3M7S9W2X4Y6Z8D0.json',
    ]);
  });
});

describe('plan run records', () => {
  it('are kept apart from work runs, read back, and listed newest first', async () => {
    const store = runStore(memoryLocalStore());
    await store.save(record());
    await store.savePlanRun(planRecord());
    await store.savePlanRun(planRecord({ id: '01J9ZK3V0QF3M7S9W2X4Y6Z8C0', update: true }));
    expect((await store.list()).runs.map((run) => run.id)).toEqual([RUN]);
    expect((await store.planRuns()).map((run) => [run.id, run.update])).toEqual([
      ['01J9ZK3V0QF3M7S9W2X4Y6Z8C0', true],
      [LATER, false],
    ]);
    expect(await store.getPlanRun(LATER)).toEqual(planRecord());
    expect(await store.getPlanRun(RUN)).toBeUndefined();
  });

  it('refuse a record that is not valid', async () => {
    const store = runStore(memoryLocalStore());
    await expect(store.savePlanRun(planRecord({ agent: 'Not An Agent' }))).rejects.toThrow();
    expect(await store.planRuns()).toEqual([]);
  });

  it('count against the daily ceiling with the work runs', async () => {
    const store = runStore(memoryLocalStore());
    await store.save(record({ state: 'finished', ended: '2026-11-18T09:20:00Z' }));
    await store.savePlanRun(planRecord());
    const spending = await store.spending();
    expect(spending).toHaveLength(2);
    // The plan run going holds its whole limit; the work run that ended, what it spent.
    expect(dailySpend(spending, NOW, 10)).toMatchObject({ spent: 0.2, reserved: 2, left: 7.8 });
  });
});

describe('run events', () => {
  it('are stored one JSON line each, with when and which attempt, secrets masked', async () => {
    const local = memoryLocalStore();
    const store = runStore(local, { env: ENV });
    await store.addEvent(RUN, 1, { type: 'text', text: `using ${SECRET} now` }, NOW);
    await store.addEvent(
      RUN,
      2,
      {
        type: 'tool',
        name: 'Bash',
        summary: 'curl -H "Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345"',
      },
      NOW,
    );

    const raw = (await local.get(runKeys(RUN).events)) ?? '';
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain('abcdefghijklmnopqrstuvwxyz012345');
    expect(raw.split('\n').filter(Boolean)).toHaveLength(2);
    expect(await store.events(RUN)).toEqual([
      {
        ts: '2026-11-18T10:00:00Z',
        attempt: 1,
        event: { type: 'text', text: 'using [hidden] now' },
      },
      {
        ts: '2026-11-18T10:00:00Z',
        attempt: 2,
        event: {
          type: 'tool',
          name: 'Bash',
          summary: 'curl -H "Authorization: Bearer [hidden]"',
        },
      },
    ]);
  });

  it('mask strings at any depth and leave numbers and flags as they are', async () => {
    const store = runStore(memoryLocalStore(), { env: ENV });
    await store.addEvent(
      RUN,
      1,
      {
        type: 'error',
        message: `failed with ${SECRET}`,
        details: { nested: [SECRET, 3, true, null] },
      } as never,
      NOW,
    );
    expect((await store.events(RUN))[0]?.event).toEqual({
      type: 'error',
      message: 'failed with [hidden]',
      details: { nested: ['[hidden]', 3, true, null] },
    });
  });

  it('pass over a line a crash cut short and still read the rest', async () => {
    const local = memoryLocalStore();
    const store = runStore(local);
    await store.addEvent(RUN, 1, { type: 'text', text: 'one' }, NOW);
    await local.append(runKeys(RUN).events, '{"ts":"2026-11-18T10:00:00Z","attem\n');
    await local.append(runKeys(RUN).events, '{"ts":"x","attempt":1}\n\n');
    await store.addEvent(RUN, 1, { type: 'text', text: 'two' }, NOW);
    expect((await store.events(RUN)).map((line) => line.event)).toEqual([
      { type: 'text', text: 'one' },
      { type: 'text', text: 'two' },
    ]);
    expect(await store.events(LATER)).toEqual([]);
  });
});

describe('raw logs', () => {
  it('mask a secret even when it arrives split between two writes', async () => {
    const store = runStore(memoryLocalStore(), { env: ENV });
    const log = store.log(RUN);
    await log.write(`first line\nthe key is ${SECRET.slice(0, 10)}`);
    expect(await store.readLog(RUN)).toBe('first line\n');
    await log.write(`${SECRET.slice(10)} ok\r\nlast`);
    await log.end();
    expect(await store.readLog(RUN)).toBe('first line\nthe key is [hidden] ok\nlast\n');
  });

  it('hide a private key printed over many lines, to its end, and keep what follows', async () => {
    const store = runStore(memoryLocalStore());
    const log = store.log(RUN);
    await log.write('before\n-----BEGIN RSA PRIVATE KEY-----\nMIIEow');
    await log.write('IBAAKCAQEA\nAbCdEf0123\n-----END RSA PRIVATE KEY----- trailing\nafter\n');
    await log.end();
    const text = await store.readLog(RUN);
    expect(text).toBe('before\n[hidden]\n[hidden] trailing\nafter\n');
    expect(text).not.toMatch(/MIIE|AbCdEf/);
  });

  it('hide everything after a private key that never ends', async () => {
    const store = runStore(memoryLocalStore());
    const log = store.log(RUN);
    await log.write('-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\nAAAA\n');
    await log.end();
    expect(await store.readLog(RUN)).toBe('[hidden]\n');
  });

  it('keep a key on one line hidden without hiding the lines after it', async () => {
    const store = runStore(memoryLocalStore());
    const log = store.log(RUN);
    await log.write('k: -----BEGIN PRIVATE KEY-----abc-----END PRIVATE KEY----- done\nnext line\n');
    await log.end();
    expect(await store.readLog(RUN)).toBe('k: [hidden] done\nnext line\n');
  });

  it('write an endless line in pieces, never cutting through a token', async () => {
    const store = runStore(memoryLocalStore(), { env: ENV });
    const log = store.log(RUN);
    // The secret sits across the point where a blind cut would fall.
    const lead = 'x'.repeat(MAX_LINE - 2_000);
    const line = `${lead} ${'y'.repeat(1_990)}${SECRET} ${'z'.repeat(MAX_LINE)}`;
    await log.write(line);
    await log.end();
    const text = await store.readLog(RUN);
    expect(text).not.toContain(SECRET.slice(0, 8));
    expect(text).toContain('[hidden]');
    const pieces = text.split('\n').filter(Boolean);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every((piece) => piece.length <= MAX_LINE)).toBe(true);
  });

  it('cut a line with no place to cut at the limit', async () => {
    const store = runStore(memoryLocalStore());
    const log = store.log(RUN);
    await log.write('a'.repeat(MAX_LINE + 10));
    await log.end();
    expect((await store.readLog(RUN)).split('\n').map((piece) => piece.length)).toEqual([
      MAX_LINE,
      10,
      0,
    ]);
  });

  it('stop growing at the size limit and say so once', async () => {
    const store = runStore(memoryLocalStore(), { maxLogBytes: 30 });
    const log = store.log(RUN);
    await log.write('0123456789\n0123456789\n0123456789\n');
    await log.write('more\n');
    await log.end();
    const text = await store.readLog(RUN);
    expect(text.startsWith('0123456789\n0123456789\n[Clara stopped keeping this log')).toBe(true);
    expect(text).toContain('it reached its limit of 30 bytes.]');
    expect(text.match(/stopped keeping/g)).toHaveLength(1);
    expect(text).not.toContain('more');
  });

  it('are empty for a run that wrote nothing', async () => {
    const store = runStore(memoryLocalStore());
    await store.log(RUN).end();
    expect(await store.readLog(RUN)).toBe('');
  });
});

describe('runs a crash left behind', () => {
  const ALIVE = new Set([7000]);
  const options = { host: 'laptop', isAlive: (pid: number) => ALIVE.has(pid), now: NOW };

  async function seeded(...runs: RunRecord[]) {
    const store = runStore(memoryLocalStore());
    for (const run of runs) await store.save(run);
    return store;
  }

  it('are closed as crashed, their open attempt ended, with a reason for a person', async () => {
    const store = await seeded(record());
    const closed = await reconcileRuns(store, options);
    expect(closed.map((run) => run.id)).toEqual([RUN]);
    const run = await store.get(RUN);
    expect(run).toMatchObject({
      state: 'finished',
      outcome: 'crashed',
      ended: '2026-11-18T10:00:00Z',
      agent_pid: null,
    });
    expect(run?.reason).toBe(
      'Clara stopped while the run was going, so how the work went is not known.',
    );
    expect(run?.attempts.map((attempt) => attempt.ended)).toEqual([
      '2026-11-18T09:05:00Z',
      '2026-11-18T10:00:00Z',
    ]);
  });

  it('say when the run was checking, and name an agent that may still be running', async () => {
    const store = await seeded(record({ state: 'checking', agent_pid: 7000 }));
    const [run] = await reconcileRuns(store, options);
    expect(run?.reason).toBe(
      'Clara stopped while the run was running its checks, so how the work went is not known. Its agent may still be running as process 7000.',
    );
  });

  it('close a plan run whose conductor is gone, so it no longer holds the ceiling', async () => {
    const store = await seeded();
    await store.savePlanRun(planRecord());
    await store.savePlanRun(planRecord({ id: '01J9ZK3V0QF3M7S9W2X4Y6Z8C0', conductor_pid: 7000 }));
    await store.savePlanRun(planRecord({ id: '01J9ZK3V0QF3M7S9W2X4Y6Z8D0', host: 'build-box' }));
    // Plan runs have no ticket to say so on, so only work runs come back.
    expect(await reconcileRuns(store, options)).toEqual([]);
    expect(await store.getPlanRun(LATER)).toMatchObject({
      state: 'finished',
      outcome: 'crashed',
      ended: '2026-11-18T10:00:00Z',
      agent_pid: null,
      reason: 'Clara stopped while the plan run was going, so it proposed nothing Clara saw.',
    });
    expect((await store.getPlanRun('01J9ZK3V0QF3M7S9W2X4Y6Z8C0'))?.state).toBe('running');
    expect((await store.getPlanRun('01J9ZK3V0QF3M7S9W2X4Y6Z8D0'))?.state).toBe('running');
  });

  it('leave alone runs that are looked after, finished or on another machine', async () => {
    const runs = [
      record({ id: '01J9ZK3V0QF3M7S9W2X4Y6Z8A1', conductor_pid: 7000 }),
      record({
        id: '01J9ZK3V0QF3M7S9W2X4Y6Z8A3',
        state: 'finished',
        outcome: 'review',
        ended: '2026-11-18T09:30:00Z',
      }),
      record({ id: '01J9ZK3V0QF3M7S9W2X4Y6Z8A4', host: 'build-box' }),
    ];
    const store = await seeded(...runs);
    expect(await reconcileRuns(store, options)).toEqual([]);
    for (const run of runs) expect(await store.get(run.id)).toEqual(run);
  });
});

describe('processAlive', () => {
  it('is true for this process and false for nonsense ids', () => {
    expect(processAlive(process.pid)).toBe(true);
    expect(processAlive(0)).toBe(false);
    expect(processAlive(-1)).toBe(false);
    expect(processAlive(1.5)).toBe(false);
  });

  // Waited for without blocking, and given room: under a full coverage run the machine is busy
  // enough that starting a process can take seconds, and a synchronous wait held the worker past
  // the default timeout. `--version` exits before Node loads anything else.
  it('is false for a process that ended', { timeout: 60_000 }, async () => {
    const child = spawn(process.execPath, ['--version'], { stdio: 'ignore' });
    const pid = child.pid;
    await new Promise<void>((done, failed) => {
      child.once('error', failed);
      child.once('exit', () => done());
    });
    expect(pid).toBeGreaterThan(0);
    expect(processAlive(pid as number)).toBe(false);
  });
});

describe('stop requests', () => {
  it('say who asked and when, and are forgotten once the run lets the ticket go', async () => {
    const store = runStore(memoryLocalStore());
    expect(await store.stopRequest(RUN)).toBeUndefined();
    await store.requestStop(RUN, { by: 'grace-hopper', at: '2026-11-18T10:00:00Z' });
    expect(await store.stopRequest(RUN)).toEqual({
      by: 'grace-hopper',
      at: '2026-11-18T10:00:00Z',
    });
    await store.release('APP-1', RUN);
    expect(await store.stopRequest(RUN)).toBeUndefined();
  });

  it('count when written by hand or cut short, without saying who', async () => {
    const local = memoryLocalStore();
    const store = runStore(local);
    await local.set(runKeys(RUN).stop, '{"by":');
    expect(await store.stopRequest(RUN)).toEqual({ by: 'someone', at: '' });
    await local.set(runKeys(RUN).stop, '{"by": 7}');
    expect(await store.stopRequest(RUN)).toEqual({ by: 'someone', at: '' });
  });
});

describe('the ticket slot', () => {
  const holder = (run: string, change: Partial<{ host: string; pid: number }> = {}) => ({
    run,
    host: 'laptop',
    pid: 4242,
    ...change,
  });
  const alive = (pid: number) => pid === 4242;

  it('goes to one run, and to the next once the first lets it go', async () => {
    const store = runStore(memoryLocalStore());
    expect(await store.take('APP-1', holder(RUN), alive)).toBeUndefined();
    expect(await store.take('APP-1', holder(LATER), alive)).toBe(RUN);
    // Another ticket is another slot.
    expect(await store.take('APP-2', holder(LATER), alive)).toBeUndefined();
    await store.release('APP-1', RUN);
    expect(await store.take('APP-1', holder(LATER), alive)).toBeUndefined();
  });

  it('is held by a live run before its record is written', async () => {
    const store = runStore(memoryLocalStore());
    await store.take('APP-1', holder(RUN), alive);
    expect(await store.get(RUN)).toBeUndefined();
    expect(await store.take('APP-1', holder(LATER, { pid: 5151 }), alive)).toBe(RUN);
  });

  it('is taken over from a run whose process is gone or whose record says it ended', async () => {
    const store = runStore(memoryLocalStore());
    await store.take('APP-1', holder(RUN, { pid: 999_999 }), alive);
    expect(await store.take('APP-1', holder(LATER), alive)).toBeUndefined();

    await store.save(record({ id: LATER, state: 'finished', outcome: 'review' }));
    expect(await store.take('APP-1', holder(RUN), alive)).toBeUndefined();
  });

  it('is left to a run on another machine sharing the folder', async () => {
    const store = runStore(memoryLocalStore());
    await store.take('APP-1', holder(RUN, { host: 'desktop', pid: 1 }), alive);
    expect(await store.take('APP-1', holder(LATER), alive)).toBe(RUN);
  });

  it('is not given up by a run that no longer holds it', async () => {
    const store = runStore(memoryLocalStore());
    await store.take('APP-1', holder(RUN), alive);
    await store.release('APP-1', LATER);
    expect(await store.take('APP-1', holder(LATER, { pid: 5151 }), alive)).toBe(RUN);
  });

  it('goes to exactly one of many taking it at once', async () => {
    const store = runStore(memoryLocalStore());
    const ids = Array.from({ length: 8 }, (_, n) => `${RUN.slice(0, -1)}${n}`);
    const held = await Promise.all(ids.map((id) => store.take('APP-1', holder(id), alive)));
    expect(held.filter((each) => each === undefined)).toHaveLength(1);
  });
});

describe('dailySpend', () => {
  const ended = (id: string, at: string, cost: number, change: Partial<RunRecord> = {}) =>
    record({
      id,
      state: 'finished',
      outcome: 'review',
      ended: at,
      usage: { cost_usd: cost, input_tokens: 0, output_tokens: 0, turns: 1 },
      ...change,
    });

  it('counts what ended in the last 24 hours, and leaves the rest of the ceiling', () => {
    const day = dailySpend(
      [
        ended('A', '2026-11-18T09:00:00Z', 1.25),
        ended('B', '2026-11-17T10:30:00Z', 2),
        ended('C', '2026-11-17T09:59:59Z', 9),
      ],
      NOW,
      20,
    );
    expect(day).toEqual({ ceiling: 20, spent: 3.25, reserved: 0, left: 16.75, frees: null });
  });

  it('reserves the whole limit of a run going, or what it spent if more', () => {
    const going = record({
      id: 'G',
      limits: { max_minutes: 45, max_turns: 60, max_budget_usd: 5 },
    });
    const over = record({
      id: 'H',
      usage: { cost_usd: 6.5, input_tokens: 0, output_tokens: 0, turns: 9 },
    });
    expect(dailySpend([going, over], NOW, 20)).toMatchObject({
      spent: 0,
      reserved: 11.5,
      left: 8.5,
    });
  });

  it('says when spending ages out enough for a run to start again', () => {
    const day = dailySpend(
      [ended('A', '2026-11-17T12:00:00Z', 6), ended('B', '2026-11-18T08:00:00Z', 4)],
      NOW,
      10,
    );
    expect(day).toMatchObject({ spent: 10, left: 0, frees: '2026-11-18T12:00:00Z' });
  });

  it('says nothing about when, while the runs going hold the ceiling', () => {
    const going = record({
      id: 'G',
      limits: { max_minutes: 45, max_turns: 60, max_budget_usd: 10 },
    });
    expect(dailySpend([going], NOW, 10)).toMatchObject({ left: 0, frees: null });
  });

  it('starts nothing under a ceiling of 0', () => {
    expect(dailySpend([], NOW, 0)).toMatchObject({ left: 0, frees: null });
  });

  it('never leaves less than nothing, and keeps to cents', () => {
    const day = dailySpend([ended('A', '2026-11-18T09:00:00Z', 0.1 + 0.2)], NOW, 0.2);
    expect(day.left).toBe(0);
    expect(day.spent).toBe(0.3);
  });
});
