/**
 * What the runs view and the review room read (D8, D9, D-115): the runs on this machine and
 * what each agent did, and the changes a ticket's branch makes. Runs live in the board's local
 * folder and the changes in its git checkout, so a board without them says why it shows none.
 */
import { describe, expect, it } from 'vitest';
import { askStore } from '../../../library/conductor/asks.js';
import { runStore } from '../../../library/conductor/runs.js';
import type { Ask } from '../../../library/model/ask.js';
import type { BranchChanges, RepoReader } from '../../../library/model/changes.js';
import { liveKey, type RunRecord, runKeys } from '../../../library/model/run.js';
import { ticketChanges } from '../../../library/ops/context.js';
import { RUN_EVENTS_PAGE, runGet, runList, runStop } from '../../../library/ops/run-reads.js';
import { ticketUpdate } from '../../../library/ops/tickets.js';
import { ticketClaim, ticketComplete } from '../../../library/ops/workflow.js';
import { AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';

const FIRST = '01J9ZK3V0QF3M7S9W2X4Y6Z8A0';
const SECOND = '01J9ZK3V0QF3M7S9W2X4Y6Z8B0';
const THIRD = '01J9ZK3V0QF3M7S9W2X4Y6Z8C0';

function record(id: string, ticket: string, change: Partial<RunRecord> = {}): RunRecord {
  return {
    v: 1,
    id,
    purpose: 'work',
    ticket,
    agent: 'claude',
    adapter: 'claude',
    model: null,
    permissions: 'guarded',
    by: PERSON,
    branch: `clara/${ticket}-cache-the-board`,
    base: 'main',
    worktree: `/home/dev/.clara-pm/worktrees/app-0123456789/${ticket}`,
    session: null,
    state: 'finished',
    outcome: 'review',
    reason: null,
    started: '2026-11-16T08:00:00Z',
    ended: '2026-11-16T08:20:00Z',
    host: 'laptop',
    conductor_pid: 4242,
    agent_pid: 4243,
    attempts: [],
    usage: { cost_usd: 1.25, input_tokens: 1200, output_tokens: 800, turns: 9 },
    session_cost_usd: 1.25,
    limits: { max_minutes: 45, max_turns: 60, max_budget_usd: 5 },
    events: 0,
    ...change,
  };
}

/** A question an agent asked in `run`, not yet answered. */
function question(run: string, ticket: string, input: string): Ask {
  return {
    v: 1,
    id: '01J9ZK3V0QF3M7S9W2X4Y6Z8Q0',
    run,
    ticket,
    agent: AGENT,
    tool: 'Bash',
    input,
    asked: '2026-11-16T08:42:00Z',
    answer: null,
  };
}

/** A board with two tickets: a finished run on the first, and one still going on the second. */
async function withRuns(): Promise<{ board: TestBoard; first: string; second: string }> {
  const board = testBoard();
  const first = await board.create('Cache the board between commands');
  const second = await board.create('Show the spend of each run');
  const store = runStore(board.local);
  await store.save(record(FIRST, first));
  await store.save(
    record(SECOND, second, {
      state: 'running',
      outcome: null,
      ended: null,
      started: '2026-11-16T08:40:00Z',
      usage: { cost_usd: 0.5, input_tokens: 300, output_tokens: 100, turns: 2 },
      session_cost_usd: 0.5,
    }),
  );
  await board.local.set(
    liveKey(second),
    JSON.stringify({ run: SECOND, host: 'laptop', pid: 4242 }),
  );
  return { board, first, second };
}

describe('run.list', () => {
  it('lists the runs here newest first, with the day’s spend and what they wait on', async () => {
    const { board, first, second } = await withRuns();
    await askStore(board.local).add(question(SECOND, second, '{"command":"npm publish"}'));
    const { value, changed, events } = await board.run(runList, PERSON);
    expect(value.runs.map((run) => [run.id, run.ticket])).toEqual([
      [SECOND, second],
      [FIRST, first],
    ]);
    expect(value).toMatchObject({ total: 2, going: 1 });
    // What the finished run spent, and the whole limit of the one going, against $20 a day.
    expect(value.day).toEqual({ ceiling: 20, spent: 1.25, reserved: 5, left: 13.75, frees: null });
    expect(value.waiting).toEqual([
      expect.objectContaining({ run: SECOND, ticket: second, tool: 'Bash', answer: null }),
    ]);
    // Reading changes nothing.
    expect(changed).toBe(false);
    expect(events).toEqual([]);
  });

  it('narrows to one ticket, by its id or its number, and cuts at the limit', async () => {
    const { board, first } = await withRuns();
    await runStore(board.local).save(record(THIRD, first, { started: '2026-11-16T08:30:00Z' }));
    const number = first.split('-')[1];
    const { value } = await board.run(runList, AGENT, { ticket: number, limit: 1 });
    expect(value.runs.map((run) => run.id)).toEqual([THIRD]);
    expect(value).toMatchObject({ total: 2, going: 0, waiting: [] });
  });

  it('refuses a ticket that is no ticket id', async () => {
    const { board } = await withRuns();
    const error = await board.refuse(runList, PERSON, { ticket: 'not a ticket' });
    expect(error.code).toBe('INVALID_ID');
  });

  it('warns about a run record it cannot read, and lists the rest', async () => {
    const { board } = await withRuns();
    await board.local.set(runKeys(THIRD).record, '{ not json');
    const { value, warnings } = await board.run(runList, PERSON);
    expect(value.total).toBe(2);
    expect(warnings.join('\n')).toContain('could not be read');
  });

  it('says runs are kept where they started, on a board with no local folder', async () => {
    const { board } = await withRuns();
    delete board.session.local;
    const error = await board.refuse(runList, PERSON);
    expect(error.code).toBe('NO_RUN');
    expect(error.message).toContain('no local folder here');
  });
});

describe('run.get', () => {
  it('shows what the agent did, a page at a time, and where to read on from', async () => {
    const { board, second } = await withRuns();
    const store = runStore(board.local);
    const at = new Date('2026-11-16T08:41:00Z');
    for (let i = 0; i < RUN_EVENTS_PAGE + 3; i++) {
      await store.addEvent(SECOND, 1, { type: 'tool', name: 'Bash', summary: `step ${i}` }, at);
    }
    const page = (await board.run(runGet, PERSON, { run: SECOND })).value;
    expect(page.run).toMatchObject({ id: SECOND, ticket: second, state: 'running' });
    expect(page.events).toHaveLength(RUN_EVENTS_PAGE);
    expect(page.events[0]).toEqual({
      ts: '2026-11-16T08:41:00Z',
      attempt: 1,
      event: { type: 'tool', name: 'Bash', summary: 'step 0' },
    });
    expect(page.next).toBe(RUN_EVENTS_PAGE);
    const rest = (await board.run(runGet, AGENT, { run: SECOND, from: page.next })).value;
    expect(rest.events.map((line) => line.event)).toEqual([
      { type: 'tool', name: 'Bash', summary: `step ${RUN_EVENTS_PAGE}` },
      { type: 'tool', name: 'Bash', summary: `step ${RUN_EVENTS_PAGE + 1}` },
      { type: 'tool', name: 'Bash', summary: `step ${RUN_EVENTS_PAGE + 2}` },
    ]);
    expect(rest.next).toBe(RUN_EVENTS_PAGE + 3);
    // Asked again from the end, a run still going has nothing new yet.
    const after = (await board.run(runGet, PERSON, { run: SECOND, from: rest.next })).value;
    expect(after).toMatchObject({ events: [], next: RUN_EVENTS_PAGE + 3 });
  });

  it('shows a finished run waiting on nothing, even with a question left open', async () => {
    const { board, first } = await withRuns();
    await askStore(board.local).add(question(FIRST, first, '{"command":"rm -rf dist"}'));
    const { value } = await board.run(runGet, PERSON, { run: FIRST });
    expect(value).toMatchObject({ events: [], next: 0, waiting: [] });
  });

  it('refuses a run that is not here, and an id that is no run id', async () => {
    const { board } = await withRuns();
    expect((await board.refuse(runGet, PERSON, { run: THIRD })).code).toBe('NO_RUN');
    expect((await board.refuse(runGet, PERSON, { run: '../config' })).code).toBe('INVALID_INPUT');
  });
});

describe('run.stop', () => {
  /** This machine, as the session tells it: `laptop`, where only `alive` runs. */
  const here = (alive: number[]) => ({
    host: 'laptop',
    alive: (pid: number) => alive.includes(pid),
  });

  it('asks the conductor of a run going here to stop it, and says who asked', async () => {
    const { board, second } = await withRuns();
    board.session.machine = here([4242]);
    const { value } = await board.run(runStop, PERSON, { run: SECOND });
    expect(value.run.ticket).toBe(second);
    expect(await runStore(board.local).stopRequest(SECOND)).toEqual({
      by: PERSON,
      at: expect.any(String),
    });
  });

  it('leaves a run that ended, one on another machine or one whose process is gone', async () => {
    const { board } = await withRuns();
    board.session.machine = here([4242]);
    expect((await board.refuse(runStop, PERSON, { run: FIRST })).message).toMatch(/ended already/);
    expect((await board.refuse(runStop, PERSON, { run: THIRD })).code).toBe('NO_RUN');
    board.session.machine = { host: 'desktop', alive: () => true };
    const elsewhere = await board.refuse(runStop, PERSON, { run: SECOND });
    expect(elsewhere.message).toMatch(/another machine, laptop/);
    expect(elsewhere.hint).toMatch(/clara stop/);
    board.session.machine = here([]);
    expect((await board.refuse(runStop, PERSON, { run: SECOND })).message).toMatch(/is gone/);
    expect(await runStore(board.local).stopRequest(SECOND)).toBeUndefined();
  });

  it('is for a person, not an agent', async () => {
    const { board } = await withRuns();
    board.session.machine = here([4242]);
    expect((await board.refuse(runStop, AGENT, { run: SECOND })).code).toBe('PERSON_ONLY');
  });
});

const CHANGES: BranchChanges = {
  base: 'main',
  branch: 'clara/APP-1-cache-the-board',
  files: [{ path: 'library/cache.ts', added: 40, removed: 3 }],
  diff: { text: 'diff --git a/library/cache.ts b/library/cache.ts\n', cut: false },
};

/** A checkout that knows only `known` branches, and records what it was asked. */
function repoOf(known: string[]): RepoReader & { asked: [string, string, number][] } {
  const asked: [string, string, number][] = [];
  return {
    asked,
    async changes(base, branch, limit) {
      asked.push([base, branch, limit]);
      return known.includes(branch) ? { ...CHANGES, base, branch } : undefined;
    },
  };
}

describe('ticket.changes', () => {
  it('reads the branch the ticket was handed in on, from the checkout', async () => {
    const board = testBoard();
    const id = await board.create('Cache the board between commands');
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketComplete, AGENT, {
      id,
      summary: 'Cached the board in .clara/.local.',
      branch: 'clara/APP-1-cache-the-board',
    });
    const repo = repoOf(['clara/APP-1-cache-the-board']);
    board.session.repo = repo;
    const { value, changed } = await board.run(ticketChanges, PERSON, { id });
    expect(value).toEqual(CHANGES);
    expect(changed).toBe(false);
    expect(repo.asked).toEqual([['main', 'clara/APP-1-cache-the-board', 400_000]]);
  });

  it('reads the ticket’s own branch when nothing was handed in', async () => {
    const board = testBoard();
    const id = await board.create('Cache the board between commands');
    await board.run(ticketUpdate, PERSON, { id, branch: 'cache-board' });
    board.session.repo = repoOf(['cache-board']);
    const { value } = await board.run(ticketChanges, AGENT, { id });
    expect(value.branch).toBe('cache-board');
  });

  it('says why it shows nothing: no branch, no checkout, or a branch not here', async () => {
    const board = testBoard();
    const id = await board.create('Cache the board between commands');
    const none = await board.refuse(ticketChanges, PERSON, { id });
    expect(none.code).toBe('NO_CHANGES');
    expect(none.hint).toContain('clara edit <id> --branch <name>');

    await board.run(ticketUpdate, PERSON, { id, branch: 'cache-board' });
    const hosted = await board.refuse(ticketChanges, PERSON, { id });
    expect(hosted.code).toBe('NO_CHANGES');
    expect(hosted.message).toContain('no checkout here');

    board.session.repo = repoOf([]);
    const missing = await board.refuse(ticketChanges, PERSON, { id });
    expect(missing.code).toBe('NO_CHANGES');
    expect(missing.message).toContain('is not in this checkout');
    expect(missing.details).toEqual({ ticket: id, branch: 'cache-board' });
  });
});
