/** How the work went, counted from a log the real operations wrote (D11). */
import { describe, expect, it } from 'vitest';
import { ticketHistories } from '../../../library/insights/history.js';
import { workReport } from '../../../library/insights/work.js';
import { sessionBegin, sessionEnd } from '../../../library/ops/chats.js';
import { insightsWork } from '../../../library/ops/insights.js';
import {
  sprintClose,
  sprintCreate,
  sprintList,
  sprintStart,
} from '../../../library/ops/sprints.js';
import { ticketUpdate } from '../../../library/ops/tickets.js';
import {
  ticketApprove,
  ticketClaim,
  ticketComplete,
  ticketMove,
  ticketRequestChanges,
} from '../../../library/ops/workflow.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

const chat = (n: number) => `01J9ZK3V0QF3M7S9W2X4Y6Z8${String(n).padStart(2, '0')}`;

/**
 * Sprint S1 starts with A (3 points), B (2) and C (5). A chat on Sonnet does A in two hours
 * and it is approved first time. Two chats on Opus do B, which is sent back once. C grows to
 * 8 points and is still going when the sprint closes; D, outside it, is moved to done by hand.
 */
async function workedBoard() {
  const board = testBoard();
  board.env.set('2026-11-02T09:00:00Z');
  await board.run(sprintCreate, PERSON, {
    name: 'Refunds',
    start: '2026-11-02',
    end: '2026-11-06',
  });
  const a = await board.create('Split a bill evenly', { sprint: 'S1', points: 3 });
  const b = await board.create('Export a month as CSV', { sprint: 'S1', points: 2 });
  const c = await board.create('Remember the last currency', { sprint: 'S1', points: 5 });
  const d = await board.create('Round to the cent');
  await board.run(sprintStart, PERSON, { id: 'S1' });

  const began = (n: number, id: string, model: string, effort: string) =>
    board.run(sessionBegin, AGENT, {
      chat: chat(n),
      role: 'ticket',
      id,
      model,
      effort,
      cwd: '/home/dev/app',
      host: 'laptop',
      pid: 4242,
    });
  const ended = (n: number) => board.run(sessionEnd, AGENT, { chat: chat(n) });

  board.env.set('2026-11-02T10:00:00Z');
  await began(1, a, 'sonnet', 'high');
  await board.run(ticketClaim, AGENT, { id: a });
  board.env.set('2026-11-02T12:00:00Z');
  await board.run(ticketComplete, AGENT, { id: a, summary: 'Splits evenly.' });
  await ended(1);
  board.env.set('2026-11-02T13:00:00Z');
  await board.run(ticketApprove, PERSON, { id: a });

  board.env.set('2026-11-03T09:00:00Z');
  await began(2, b, 'opus', 'xhigh');
  await board.run(ticketClaim, AGENT, { id: b });
  board.env.set('2026-11-03T10:00:00Z');
  await board.run(ticketComplete, AGENT, { id: b, summary: 'CSV export.' });
  await ended(2);
  await board.run(ticketRequestChanges, PERSON, { id: b, note: 'Quote fields with commas.' });
  board.env.set('2026-11-03T14:00:00Z');
  await began(3, b, 'opus', 'xhigh');
  board.env.set('2026-11-03T15:00:00Z');
  await board.run(ticketComplete, AGENT, { id: b, summary: 'Quoted.' });
  await ended(3);
  board.env.set('2026-11-03T16:00:00Z');
  await board.run(ticketApprove, PERSON, { id: b });

  board.env.set('2026-11-04T09:00:00Z');
  await board.run(ticketMove, PERSON, { id: c, to: 'in_progress' });
  await board.run(ticketUpdate, PERSON, { id: c, points: 8 });
  await board.run(ticketMove, PERSON, { id: d, to: 'done' });

  board.env.set('2026-11-06T17:00:00Z');
  await board.run(sprintClose, PERSON, {});
  board.env.set('2026-11-06T18:00:00Z');
  return { board, a, b, c, d };
}

async function report(board: Awaited<ReturnType<typeof workedBoard>>['board'], days = 28) {
  const events = await board.events();
  const { sprints } = (await board.run(sprintList, PERSON, {})).value;
  return workReport({
    histories: ticketHistories(events),
    events,
    sprints,
    days,
    now: new Date('2026-11-06T18:00:00Z'),
  });
}

describe('workReport', () => {
  it('counts the work sent back among the tickets done', async () => {
    const { board } = await workedBoard();
    // A, B and D were done; B was sent back once.
    expect((await report(board)).rework).toEqual({ done: 3, sent_back: 1, rounds: 1, rate: 0.33 });
  });

  it('gives the time in each status only for tickets that passed through it', async () => {
    const { board } = await workedBoard();
    const { status_time } = await report(board);
    // To do: A an hour, B a day, D two days, straight to done, so nothing else for D.
    // In progress: A two hours; B an hour, then five more after it was sent back.
    // In review: A an hour; B no time before the change asked for, then an hour.
    expect(status_time).toEqual({
      todo: { count: 3, p50: 24, p85: 48, p95: 48 },
      in_progress: { count: 2, p50: 2, p85: 6, p95: 6 },
      blocked: { count: 0, p50: null, p85: null, p95: null },
      in_review: { count: 2, p50: 1, p85: 1, p95: 1 },
    });
  });

  it('sets each estimate against its cycle time, leaving out tickets without points', async () => {
    const { board } = await workedBoard();
    // B, 2 points: in progress at 09:00, done at 16:00, 7 hours. A, 3 points: 3 hours.
    expect((await report(board)).estimates).toEqual([
      { points: 2, cycle_time: { count: 1, p50: 7, p85: 7, p95: 7 } },
      { points: 3, cycle_time: { count: 1, p50: 3, p85: 3, p95: 3 } },
    ]);
  });

  it('shows how far a closed sprint moved from its commitment and what it handed back', async () => {
    const { board } = await workedBoard();
    expect((await report(board)).sprints).toEqual([
      { sprint: 'S1', name: 'Refunds', committed: 10, at_close: 13, done: 5, returned: 1 },
    ]);
  });

  it('scores each model and effort from the last chat on each ticket done, in hours', async () => {
    const { board } = await workedBoard();
    expect((await report(board)).chats).toEqual([
      {
        model: 'opus',
        effort: 'xhigh',
        chats: 2,
        done: 1,
        judged: 1,
        first_pass: 0,
        first_pass_rate: 0,
        // Two chats of one hour each.
        hours: { count: 1, p50: 2, p85: 2, p95: 2 },
      },
      {
        model: 'sonnet',
        effort: 'high',
        chats: 1,
        done: 1,
        judged: 1,
        first_pass: 1,
        first_pass_rate: 1,
        hours: { count: 1, p50: 2, p85: 2, p95: 2 },
      },
    ]);
  });

  it("names another agent's chats by the agent, with its model when one was chosen (D-169)", async () => {
    const board = testBoard();
    board.env.set('2026-11-02T09:00:00Z');
    const ids = [await board.create('Split a bill'), await board.create('Round to the cent')];
    for (const [n, model] of [
      [1, 'gpt-5-codex'],
      [2, undefined],
    ] as const) {
      const id = ids[n - 1] as string;
      await board.run(sessionBegin, AGENT, {
        chat: chat(n),
        role: 'ticket',
        id,
        agent: 'codex',
        ...(model === undefined ? {} : { model }),
        cwd: '/home/dev/app',
        host: 'laptop',
        pid: 4242,
      });
      await board.run(ticketClaim, AGENT, { id });
      await board.run(ticketComplete, AGENT, { id, summary: 'Done.' });
      await board.run(sessionEnd, AGENT, { chat: chat(n) });
      await board.run(ticketApprove, PERSON, { id });
    }
    const events = await board.events();
    const value = workReport({
      histories: ticketHistories(events),
      events,
      sprints: [],
      days: 28,
      now: new Date('2026-11-03T09:00:00Z'),
    });
    expect(value.chats.map((row) => [row.model, row.effort, row.done])).toEqual([
      ['codex', null, 1],
      ['codex gpt-5-codex', null, 1],
    ]);
  });

  it('counts nothing done outside the window, and says so', async () => {
    const { board } = await workedBoard();
    const value = await report(board, 1);
    expect(value.from).toBe('2026-11-06');
    expect(value.rework).toEqual({ done: 0, sent_back: 0, rounds: 0, rate: null });
    expect(value.estimates).toEqual([]);
    expect(value.chats).toEqual([]);
    // A closed sprint is shown whatever the window.
    expect(value.sprints).toHaveLength(1);
  });
});

describe('insights.work', () => {
  it('is the report, read by a person or an agent, and refuses a window of no days', async () => {
    const { board } = await workedBoard();
    const { value } = await board.run(insightsWork, PERSON, { days: 7 });
    expect(value).toEqual(await report(board, 7));
    expect((await board.run(insightsWork, AGENT, {})).value.days).toBe(28);
    expect((await board.refuse(insightsWork, PERSON, { days: 0 })).code).toBe('INVALID_INPUT');
  });
});
