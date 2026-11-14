/**
 * The insight operations over a log the real operations wrote: which work a forecast counts,
 * a scorecard's window, and the board at a past moment, held to the board as it really stood
 * then (D11, D-118).
 */
import { describe, expect, it } from 'vitest';
import { replayer } from '../../../library/log/replay.js';
import { activityUndo } from '../../../library/ops/activity.js';
import {
  boardAt,
  insightsFlow,
  insightsForecast,
  insightsScorecard,
} from '../../../library/ops/insights.js';
import { sprintClose, sprintCreate, sprintStart } from '../../../library/ops/sprints.js';
import { ticketArchive, ticketAssign, ticketUpdate } from '../../../library/ops/tickets.js';
import {
  ticketApprove,
  ticketBlock,
  ticketClaim,
  ticketComplete,
  ticketMove,
  ticketRequestChanges,
} from '../../../library/ops/workflow.js';
import { AGENT, OTHER_AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';

const DAY = 86_400_000;

/** Moves the board's clock on by whole days from where it is. */
function later(board: TestBoard, days: number): void {
  board.env.advance(days * DAY);
}

/** Claims, hands in and approves a ticket as an agent. */
async function finish(board: TestBoard, id: string, agent = AGENT): Promise<void> {
  await board.run(ticketClaim, agent, { id });
  await board.run(ticketComplete, agent, { id, summary: 'Done and checked.' });
  await board.run(ticketApprove, PERSON, { id });
}

describe('insights.flow', () => {
  it('reads how work flowed over the days asked for', async () => {
    const board = testBoard();
    board.env.set('2026-11-02T09:00:00Z');
    const a = await board.create('Parse the bank export', { points: 3 });
    await board.create('Match payees to contacts');
    later(board, 1);
    await finish(board, a);
    later(board, 2);
    const { value } = await board.run(insightsFlow, PERSON, { days: 7 });
    expect(value).toMatchObject({ days: 7, done: 1, points_done: 3, wip: 0 });
    expect(value.flow).toHaveLength(7);
    expect(value.flow.at(-1)).toMatchObject({ todo: 1, done: 1 });
    expect((await board.refuse(insightsFlow, PERSON, { days: 0 })).code).toBe('INVALID_INPUT');
  });
});

describe('insights.forecast', () => {
  /** Three tickets done a day for four days, then a sprint, a backlog and an epic. */
  async function pacedBoard() {
    const board = testBoard();
    board.env.set('2026-11-02T09:00:00Z');
    for (let day = 0; day < 4; day += 1) {
      for (let n = 0; n < 3; n += 1)
        await finish(board, await board.create(`Old work ${day}.${n}`));
      later(board, 1);
    }
    const epic = await board.create('Sharing a budget', { type: 'epic' });
    await board.run(sprintCreate, PERSON, {
      name: 'Sharing',
      start: '2026-11-06',
      end: '2026-11-13',
    });
    const inSprint = [
      await board.create('Invite by email', { sprint: 'S1', epic }),
      await board.create('Accept an invitation', { sprint: 'S1', epic }),
    ];
    const outside = await board.create('Leave a shared budget', { epic });
    const backlog = await board.create('Share with a link', { status: 'backlog' });
    await board.run(sprintStart, PERSON, { id: 'S1' });
    return { board, epic, inSprint, outside, backlog };
  }

  it('counts the active sprint by default, and gives the chance of finishing by its end', async () => {
    const { board, inSprint } = await pacedBoard();
    // Over the last five days, today with nothing done yet: 3, 3, 3, 3 and 0.
    const { value } = await board.run(insightsForecast, PERSON, { history_days: 5 });
    expect(value).toMatchObject({ sprint: 'S1', left: inSprint });
    expect(value.scope).toBe('sprint S1, Sharing');
    expect(value.forecast).toMatchObject({ remaining: 2, done_in_history: 12, seed: 1 });
    // Two left: four days in five do it alone, and the sprint's end is a week off.
    expect(value.forecast).toMatchObject({
      p50: { days: 0, date: '2026-11-06' },
      by: { date: '2026-11-13', chance: 1 },
    });
  });

  it('counts the open tickets a query matches, without the epic itself', async () => {
    const { board, epic, inSprint, outside } = await pacedBoard();
    const { value } = await board.run(insightsForecast, PERSON, { query: `epic:${epic}` });
    expect(value.sprint).toBeUndefined();
    expect(value.left).toEqual([...inSprint, outside]);
    expect(value.scope).toBe(`the tickets matching "epic:${epic}"`);
    expect('by' in value.forecast).toBe(false);

    // A query and a sprint together count what both hold.
    const both = await board.run(insightsForecast, PERSON, { query: `epic:${epic}`, sprint: '1' });
    expect(both.value.left).toEqual(inSprint);
  });

  it('counts everything open outside the backlog when no sprint is running', async () => {
    const { board, inSprint, outside, backlog } = await pacedBoard();
    await board.run(sprintClose, PERSON, {});
    const { value } = await board.run(insightsForecast, PERSON, {});
    expect(value.scope).toBe('the open work outside the backlog');
    expect(value.left).toEqual([...inSprint, outside]);
    expect(value.left).not.toContain(backlog);

    // Closing the sprint took its unfinished work out of it.
    const closed = await board.run(insightsForecast, PERSON, { sprint: 'S1' });
    expect(closed.value.left).toEqual([]);
    expect(closed.value.forecast).toMatchObject({
      cannot: expect.stringContaining('Nothing is left'),
    });
  });

  it('gives the same dates for the same log, seed and day, and says why it cannot', async () => {
    const board = testBoard();
    board.env.set('2026-11-02T09:00:00Z');
    for (let day = 0; day < 10; day += 1) {
      if (day % 3 !== 1) await finish(board, await board.create(`Work ${day}`));
      later(board, 1);
    }
    for (let n = 0; n < 6; n += 1) await board.create(`Left ${n}`);
    const at = (seed: number) => board.run(insightsForecast, PERSON, { seed, trials: 2000 });
    const first = await at(9);
    expect((await at(9)).value.forecast).toEqual(first.value.forecast);
    expect(first.value.forecast).toMatchObject({ remaining: 6, trials: 2000, seed: 9 });

    const empty = testBoard();
    await empty.create('The first ticket');
    const { value } = await empty.run(insightsForecast, PERSON, {});
    expect(value.forecast).toMatchObject({ remaining: 1, done_in_history: 0 });
    expect('cannot' in value.forecast && value.forecast.cannot).toContain(
      'No ticket was done in the last 28 days',
    );
  });

  it('refuses a sprint that does not exist and a seed out of range', async () => {
    const { board } = await pacedBoard();
    expect((await board.refuse(insightsForecast, PERSON, { sprint: '9' })).code).toBe('NOT_FOUND');
    expect((await board.refuse(insightsForecast, PERSON, { seed: -1 })).code).toBe('INVALID_INPUT');
    expect((await board.refuse(insightsForecast, PERSON, { query: ' ' })).code).toBe(
      'INVALID_INPUT',
    );
  });
});

describe('insights.scorecard', () => {
  it('scores only what happened within the window asked for', async () => {
    const board = testBoard();
    board.env.set('2026-11-02T09:00:00Z');
    await finish(board, await board.create('Round to the cent'), OTHER_AGENT);
    later(board, 3);
    await finish(board, await board.create('Split a bill evenly'));
    later(board, 1);

    const all = await board.run(insightsScorecard, PERSON, {});
    expect(all.value.since).toBeUndefined();
    expect(all.value.rows.map((row) => row.agent).sort()).toEqual([AGENT, OTHER_AGENT]);

    const recent = await board.run(insightsScorecard, PERSON, { since: '2d' });
    expect(recent.value.since).toBe('2d');
    expect(recent.value.rows).toEqual([expect.objectContaining({ agent: AGENT, finished: 1 })]);
    expect(recent.value.hand_ins).toHaveLength(1);

    expect((await board.refuse(insightsScorecard, PERSON, { since: '2 days' })).code).toBe(
      'INVALID_INPUT',
    );
  });
});

describe('board.at', () => {
  type Seen = {
    id: string;
    title: string;
    status: string;
    assignee?: string;
    sprint?: string;
    points?: number;
  };

  /** The live board as it is now, in the shape `board.at` gives. */
  async function seen(board: TestBoard): Promise<Seen[]> {
    const live = (await board.board()).tickets;
    return [...live.values()]
      .sort((a, b) => Number(a.id.split('-')[1]) - Number(b.id.split('-')[1]))
      .map((ticket) => ({
        id: ticket.id,
        title: ticket.title,
        status: ticket.status,
        ...(ticket.assignee !== undefined && { assignee: ticket.assignee }),
        ...(ticket.sprint !== undefined && { sprint: ticket.sprint }),
        ...(ticket.points !== undefined && { points: ticket.points }),
      }));
  }

  it('replays the board exactly as it stood after every change', async () => {
    const board = testBoard();
    board.env.set('2026-11-02T09:00:00Z');
    const moments: { at: string; board: Seen[] }[] = [];
    const step = async (change: () => Promise<unknown>) => {
      await change();
      const last = (await board.events()).at(-1)?.ts as string;
      moments.push({ at: last, board: await seen(board) });
      later(board, 0.25);
    };
    let a = '';
    let b = '';
    let c = '';
    await step(async () => {
      a = await board.create('Import a bank statement', { points: 3 });
    });
    await step(async () => {
      b = await board.create('Tag spending by category', { points: 2 });
    });
    await step(async () => {
      c = await board.create('Warn when a budget runs low');
    });
    await step(() => board.run(sprintCreate, PERSON, { name: 'Imports' }));
    await step(() => board.run(ticketUpdate, PERSON, { id: a, sprint: 'S1' }));
    await step(() =>
      board.run(ticketUpdate, PERSON, { id: b, title: 'Tag each payment', points: 5 }),
    );
    await step(() => board.run(ticketClaim, AGENT, { id: a }));
    await step(() =>
      board.run(ticketBlock, AGENT, {
        id: a,
        reason: 'Bank formats',
        question: 'Which banks first?',
      }),
    );
    await step(() => board.run(ticketMove, PERSON, { id: a, to: 'in_progress' }));
    await step(() => board.run(ticketComplete, AGENT, { id: a, summary: 'OFX and CSV.' }));
    await step(() => board.run(ticketRequestChanges, PERSON, { id: a, note: 'QIF too.' }));
    await step(() => board.run(ticketComplete, AGENT, { id: a, summary: 'OFX, CSV and QIF.' }));
    await step(() => board.run(ticketApprove, PERSON, { id: a }));
    await step(() => board.run(ticketAssign, PERSON, { id: b, assignee: OTHER_AGENT }));
    await step(() => board.run(ticketUpdate, PERSON, { id: b, points: null }));
    await step(() => board.run(ticketArchive, PERSON, { id: c }));

    for (const moment of moments) {
      const { value } = await board.run(boardAt, PERSON, { at: moment.at });
      expect(value.tickets, moment.at).toEqual(moment.board);
    }
    // Between two changes, the board is as the earlier one left it.
    const between = new Date(Date.parse(moments[6]?.at as string) + 60_000).toISOString();
    expect((await board.run(boardAt, PERSON, { at: between })).value.tickets).toEqual(
      moments[6]?.board,
    );
  });

  it('agrees with a replay of the whole log at its last moment', async () => {
    const board = testBoard();
    const id = await board.create('Import a bank statement');
    await finish(board, id);
    const events = await board.events();
    const { value } = await board.run(boardAt, PERSON, { at: events.at(-1)?.ts as string });
    expect(value.tickets.map((ticket) => [ticket.id, ticket.status])).toEqual(
      [...replayer(events).at(Number.POSITIVE_INFINITY).values()].map((ticket) => [
        ticket.id,
        ticket.status,
      ]),
    );
    expect(value.last).toBe(events.at(-1)?.ts);
    expect(value.first).toBe(events[0]?.ts);
  });

  it('shows a change undone later as it stood before the undo', async () => {
    const board = testBoard();
    board.env.set('2026-11-02T09:00:00Z');
    const id = await board.create('Import a bank statement');
    board.env.set('2026-11-02T10:00:00Z');
    await board.run(ticketMove, PERSON, { id, to: 'in_progress' });
    board.env.set('2026-11-02T10:05:00Z');
    await board.run(activityUndo, PERSON, {});
    const status = async (at: string) =>
      (await board.run(boardAt, PERSON, { at })).value.tickets[0]?.status;
    expect(await status('2026-11-02T09:30:00Z')).toBe('todo');
    // Between the change and its undo, the board had it.
    expect(await status('2026-11-02T10:02:00Z')).toBe('in_progress');
    expect(await status('2026-11-02T10:05:00Z')).toBe('todo');
  });

  it('reads a date as the end of that day in UTC', async () => {
    const board = testBoard();
    board.env.set('2026-11-02T23:30:00Z');
    const id = await board.create('Import a bank statement');
    board.env.set('2026-11-03T00:30:00Z');
    await board.run(ticketClaim, AGENT, { id });
    const day = await board.run(boardAt, PERSON, { at: '2026-11-02' });
    expect(day.value.at).toBe('2026-11-02T23:59:59.999Z');
    expect(day.value.tickets).toEqual([{ id, title: 'Import a bank statement', status: 'todo' }]);
    const next = await board.run(boardAt, PERSON, { at: '2026-11-03' });
    expect(next.value.tickets).toEqual([
      { id, title: 'Import a bank statement', status: 'in_progress', assignee: AGENT },
    ]);
    const zoned = await board.run(boardAt, PERSON, { at: '2026-11-03T02:00:00+01:00' });
    expect(zoned.value.tickets[0]?.status).toBe('in_progress');
  });

  it('says when the moment comes before the log, and shows an empty board', async () => {
    const board = testBoard();
    board.env.set('2026-11-02T09:00:00Z');
    await board.create('Import a bank statement');
    const before = await board.run(boardAt, PERSON, { at: '2026-10-30' });
    expect(before.value.tickets).toEqual([]);
    expect(before.warnings).toEqual(['The log starts on 2026-11-02; nothing had happened yet.']);

    const empty = testBoard();
    const none = await empty.run(boardAt, PERSON, { at: '2026-11-02' });
    expect(none.value).toMatchObject({ first: null, last: null, tickets: [] });
  });

  it('refuses a moment it cannot read', async () => {
    const board = testBoard();
    for (const at of ['yesterday', '2026-13-01', '2026-11-02T09:00:00', '']) {
      expect((await board.refuse(boardAt, PERSON, { at })).code, at).toBe('INVALID_INPUT');
    }
  });
});
