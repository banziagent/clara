/** A sprint day by day, from the log: scope and done at the end of each day. */
import { describe, expect, it } from 'vitest';
import { sprintDays } from '../../../library/insights/burndown.js';
import { replay, replayer } from '../../../library/log/replay.js';
import {
  sprintBurndown,
  sprintClose,
  sprintCreate,
  sprintStart,
} from '../../../library/ops/sprints.js';
import { ticketArchive, ticketUpdate } from '../../../library/ops/tickets.js';
import { ticketMove } from '../../../library/ops/workflow.js';
import { PERSON, testBoard } from '../../helpers/board.js';

const HOUR = 60 * 60 * 1000;

/** The days as `[date, points, points done, tickets, tickets done]`, easy to read in a test. */
const rows = (
  days: {
    date: string;
    points: number;
    points_done: number;
    tickets: number;
    tickets_done: number;
  }[],
) => days.map((day) => [day.date, day.points, day.points_done, day.tickets, day.tickets_done]);

async function sprintBoard() {
  const board = testBoard();
  board.env.set('2026-11-16T09:00:00Z');
  await board.run(sprintCreate, PERSON, {
    name: 'Refunds',
    start: '2026-11-16',
    end: '2026-11-20',
  });
  const a = await board.create('A', { sprint: 'S1', points: 3 });
  const b = await board.create('B', { sprint: 'S1', points: 5 });
  const c = await board.create('C', { sprint: 'S1' });
  await board.run(sprintStart, PERSON, { id: 'S1' });
  return { board, a, b, c };
}

describe('sprintDays', () => {
  it('counts what was in the sprint and done at the end of each day', async () => {
    const { board, a, b, c } = await sprintBoard();
    // Day two: A is done; a new ticket joins with 2 points.
    board.env.set('2026-11-17T10:00:00Z');
    await board.run(ticketMove, PERSON, { id: a, to: 'done' });
    const d = await board.create('D', { points: 2 });
    await board.run(ticketUpdate, PERSON, { id: d, sprint: 'S1' });
    // Day three: B grows to 8 points and is done; C leaves the sprint.
    board.env.set('2026-11-18T15:00:00Z');
    await board.run(ticketUpdate, PERSON, { id: b, points: 8 });
    await board.run(ticketMove, PERSON, { id: b, to: 'done' });
    await board.run(ticketUpdate, PERSON, { id: c, sprint: null });

    const value = (await board.run(sprintBurndown, PERSON, { id: 'S1' })).value;
    expect(rows(value.days)).toEqual([
      ['2026-11-16', 8, 0, 3, 0],
      ['2026-11-17', 10, 3, 4, 1],
      ['2026-11-18', 13, 11, 3, 2],
    ]);
  });

  it('stops a closed sprint just before it closed, before its unfinished work left', async () => {
    const { board, a } = await sprintBoard();
    board.env.set('2026-11-17T10:00:00Z');
    await board.run(ticketMove, PERSON, { id: a, to: 'done' });
    board.env.set('2026-11-20T17:00:00Z');
    await board.run(sprintClose, PERSON, {});
    // Later events do not change a closed sprint's days.
    board.env.set('2026-11-23T09:00:00Z');
    const value = (await board.run(sprintBurndown, PERSON, { id: 'S1' })).value;
    expect(value.days.map((day) => day.date)).toEqual([
      '2026-11-16',
      '2026-11-17',
      '2026-11-18',
      '2026-11-19',
      '2026-11-20',
    ]);
    expect(rows(value.days).at(-1)).toEqual(['2026-11-20', 8, 3, 3, 1]);
  });

  it('keeps finished work that was archived, and drops unfinished work that was', async () => {
    const { board, a, b } = await sprintBoard();
    board.env.set('2026-11-17T10:00:00Z');
    await board.run(ticketMove, PERSON, { id: a, to: 'done' });
    await board.run(ticketArchive, PERSON, { id: a });
    await board.run(ticketArchive, PERSON, { id: b });
    const value = (await board.run(sprintBurndown, PERSON, { id: 'S1' })).value;
    expect(rows(value.days).at(-1)).toEqual(['2026-11-17', 3, 3, 2, 1]);
  });

  it('starts on the day it was started when that was before its start date', async () => {
    const board = testBoard();
    board.env.set('2026-11-14T09:00:00Z');
    await board.run(sprintCreate, PERSON, { name: 'Early', start: '2026-11-16' });
    await board.create('A', { sprint: 'S1', points: 1 });
    await board.run(sprintStart, PERSON, { id: 'S1' });
    board.env.set('2026-11-15T12:00:00Z');
    const days = (await board.run(sprintBurndown, PERSON, { id: 'S1' })).value.days;
    expect(days.map((day) => day.date)).toEqual(['2026-11-14', '2026-11-15']);
  });

  it('has no days for a planned sprint, and the active one is the default', async () => {
    const { board } = await sprintBoard();
    await board.run(sprintCreate, PERSON, { name: 'Next' });
    expect((await board.run(sprintBurndown, PERSON, { id: 'S2' })).value.days).toEqual([]);
    expect((await board.run(sprintBurndown, PERSON)).value.sprint.id).toBe('S1');
  });

  it('reports at most a year of days, the latest ones', async () => {
    const { board } = await sprintBoard();
    board.env.set('2028-01-01T09:00:00Z');
    const { sprint } = (await board.run(sprintBurndown, PERSON, { id: 'S1' })).value;
    const days = sprintDays(sprint, await board.events(), new Date('2028-01-01T09:00:00Z'));
    expect(days).toHaveLength(366);
    expect(days.at(-1)?.date).toBe('2028-01-01');
  });
});

describe('replayer', () => {
  it('reaches the same board as replay, moment by moment', async () => {
    const { board, a } = await sprintBoard();
    board.env.set('2026-11-17T10:00:00Z');
    await board.run(ticketMove, PERSON, { id: a, to: 'in_progress' });
    const events = await board.events();
    const walk = replayer(events);
    const before = Date.parse('2026-11-17T00:00:00Z');
    expect(walk.at(before).get(a)?.status).toBe('todo');
    expect(walk.at(before + 24 * HOUR)).toEqual(replay(events));
  });
});
