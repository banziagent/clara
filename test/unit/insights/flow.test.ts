/** Flow, history and forecast, counted from a log written by the real operations (D11). */
import { describe, expect, it } from 'vitest';
import {
  cumulativeFlow,
  DAY,
  flowReport,
  percentile,
  spread,
  weekOf,
} from '../../../library/insights/flow.js';
import { dailyThroughput, forecast, seededRandom } from '../../../library/insights/forecast.js';
import {
  doneAt,
  startedAt,
  statusAt,
  statusOf,
  ticketHistories,
  timeIn,
} from '../../../library/insights/history.js';
import { replay, replayEach } from '../../../library/log/replay.js';
import type { Event, Status } from '../../../library/model/types.js';
import { activityUndo } from '../../../library/ops/activity.js';
import { ticketArchive } from '../../../library/ops/tickets.js';
import { ticketMove } from '../../../library/ops/workflow.js';
import { PERSON, testBoard } from '../../helpers/board.js';

const at = (iso: string) => Date.parse(iso);

/**
 * Four tickets made on Monday 2 November. A goes through review and is done on Thursday; B is
 * blocked for two days and done the next Monday; C is started that Monday and still going; D
 * waits in todo.
 */
async function flowBoard() {
  const board = testBoard();
  const step = async (when: string, id: string, to: Status) => {
    board.env.set(when);
    await board.run(ticketMove, PERSON, { id, to });
  };
  board.env.set('2026-11-02T09:00:00Z');
  const a = await board.create('Split a bill evenly', { points: 3 });
  const b = await board.create('Export a month as CSV', { points: 5 });
  const c = await board.create('Remember the last currency');
  const d = await board.create('Round to the cent');
  await step('2026-11-03T09:00:00Z', a, 'in_progress');
  await step('2026-11-03T12:00:00Z', b, 'in_progress');
  await step('2026-11-04T09:00:00Z', a, 'in_review');
  await step('2026-11-04T12:00:00Z', b, 'blocked');
  await step('2026-11-05T09:00:00Z', a, 'done');
  await step('2026-11-06T12:00:00Z', b, 'in_progress');
  await step('2026-11-09T09:00:00Z', c, 'in_progress');
  await step('2026-11-09T12:00:00Z', b, 'done');
  return { board, a, b, c, d };
}

describe('ticketHistories', () => {
  it('reads each ticket as stretches of time in one status', async () => {
    const { board, a, b, c, d } = await flowBoard();
    const histories = ticketHistories(await board.events());
    const stretches = (id: string) =>
      histories.get(id)?.stretches.map((stretch) => [stretch.status, stretch.from, stretch.to]);
    // The test board's clock moves a second with each change, so B was made just after nine.
    const made = histories.get(b)?.created as number;
    expect(made - at('2026-11-02T09:00:00Z')).toBeLessThan(10_000);
    expect(stretches(b)).toEqual([
      ['todo', made, at('2026-11-03T12:00:00Z')],
      ['in_progress', at('2026-11-03T12:00:00Z'), at('2026-11-04T12:00:00Z')],
      ['blocked', at('2026-11-04T12:00:00Z'), at('2026-11-06T12:00:00Z')],
      ['in_progress', at('2026-11-06T12:00:00Z'), at('2026-11-09T12:00:00Z')],
      ['done', at('2026-11-09T12:00:00Z'), undefined],
    ]);
    expect(stretches(d)).toEqual([['todo', histories.get(d)?.created, undefined]]);
    expect(histories.get(a)?.points).toBe(3);
    expect(histories.get(c)?.points).toBeUndefined();
  });

  it('answers when a ticket started, was done and what it was at a moment', async () => {
    const { board, a, b, c } = await flowBoard();
    const histories = ticketHistories(await board.events());
    const hb = histories.get(b);
    const hc = histories.get(c);
    if (hb === undefined || hc === undefined) throw new Error('the tickets have histories');
    expect(startedAt(hb)).toBe(at('2026-11-03T12:00:00Z'));
    expect(doneAt(hb)).toBe(at('2026-11-09T12:00:00Z'));
    expect(doneAt(hc)).toBeUndefined();
    expect(statusOf(hc)).toBe('in_progress');
    expect(statusAt(hb, at('2026-11-05T00:00:00Z'))).toBe('blocked');
    expect(statusAt(hb, at('2026-11-02T08:59:59Z'))).toBeUndefined();
    expect(timeIn(hb, 'blocked', Date.now())).toBe(2 * DAY);
    // A stretch still going counts up to the moment asked about.
    expect(timeIn(hc, 'in_progress', at('2026-11-10T09:00:00Z'))).toBe(DAY);
    expect(histories.get(a)?.archived).toBe(false);
  });

  it('treats an undone move as never made, and keeps the archive as the log leaves it', async () => {
    const { board, d, a } = await flowBoard();
    board.env.set('2026-11-10T09:00:00Z');
    await board.run(ticketMove, PERSON, { id: d, to: 'in_progress' });
    await board.run(activityUndo, PERSON, {});
    await board.run(ticketArchive, PERSON, { id: a });
    const histories = ticketHistories(await board.events());
    expect(histories.get(d)?.stretches.map((stretch) => stretch.status)).toEqual(['todo']);
    expect(histories.get(a)?.archived).toBe(true);
  });

  it('keeps a ticket’s history when a renumber moves another creation of its number away', () => {
    const event = (
      id: string,
      ts: string,
      ticket: string,
      kind: string,
      data: Record<string, unknown>,
    ): Event => ({ v: 1, id, ts, actor: PERSON, kind, ticket, data });
    const ours = event('E1', '2026-11-02T09:00:00Z', 'GEN-2', 'created', {
      title: 'Password reset',
      status: 'todo',
    });
    const moved = event('E2', '2026-11-03T09:00:00Z', 'GEN-2', 'moved', {
      from: 'todo',
      to: 'in_progress',
    });
    // Another branch made a GEN-2 of its own; the merge brought it in, and doctor renumbered it.
    const theirs = event('E3', '2026-11-04T09:00:00Z', 'GEN-2', 'created', {
      title: 'Email links',
      status: 'todo',
    });
    const renumbered = event('E4', '2026-11-05T09:00:00Z', 'GEN-3', 'renumbered', {
      from: 'GEN-2',
      event: 'E3',
      status: 'todo',
    });
    const histories = ticketHistories([ours, moved, theirs, renumbered]);
    expect(histories.get('GEN-2')).toEqual({
      id: 'GEN-2',
      created: at(ours.ts),
      stretches: [
        { status: 'todo', from: at(ours.ts), to: at(moved.ts) },
        { status: 'in_progress', from: at(moved.ts) },
      ],
      archived: false,
    });
    expect(histories.get('GEN-3')).toEqual({
      id: 'GEN-3',
      created: at(renumbered.ts),
      stretches: [{ status: 'todo', from: at(renumbered.ts) }],
      archived: false,
    });
  });

  it('starts again when a ticket that was done is reopened, so it is not done now', async () => {
    const { board, a } = await flowBoard();
    board.env.set('2026-11-10T09:00:00Z');
    await board.run(ticketMove, PERSON, { id: a, to: 'in_progress' });
    const history = ticketHistories(await board.events()).get(a);
    if (history === undefined) throw new Error('A has a history');
    expect(doneAt(history)).toBeUndefined();
    // Its start is still the first time work began on it.
    expect(startedAt(history)).toBe(at('2026-11-03T09:00:00Z'));
  });
});

describe('replayEach', () => {
  it('ends at the board replay gives, and names the status before each event', async () => {
    const { board, b } = await flowBoard();
    const events = await board.events();
    const moves: [string, Status | undefined][] = [];
    let last: ReadonlyMap<string, unknown> = new Map();
    replayEach(events, (event, _time, before, tickets) => {
      if (event.ticket === b) moves.push([event.kind, before]);
      last = tickets;
    });
    expect(moves).toEqual([
      ['created', undefined],
      ['moved', 'todo'],
      ['moved', 'in_progress'],
      ['moved', 'blocked'],
      ['moved', 'in_progress'],
    ]);
    expect(last).toEqual(replay(events));
  });
});

describe('percentile and spread', () => {
  it('takes the nearest rank, and gives none for no values', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([4], 95)).toBe(4);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([1, 2, 3, 4], 85)).toBe(4);
    expect(percentile([1, 2, 3, 4], 0)).toBe(1);
  });

  it('gives durations in days, to one decimal', () => {
    expect(spread([3 * DAY, DAY / 2, 7.125 * DAY])).toEqual({
      count: 3,
      p50: 3,
      p85: 7.1,
      p95: 7.1,
    });
    expect(spread([])).toEqual({ count: 0, p50: null, p85: null, p95: null });
  });

  it('starts a week on Monday', () => {
    expect(weekOf(at('2026-11-08T23:59:59Z'))).toBe('2026-11-02');
    expect(weekOf(at('2026-11-09T00:00:00Z'))).toBe('2026-11-09');
  });
});

describe('flowReport', () => {
  it('counts what was finished in the window, how long it took and what is in progress', async () => {
    const { board } = await flowBoard();
    const events = await board.events();
    const report = flowReport({
      histories: ticketHistories(events),
      events,
      sprints: [],
      days: 14,
      now: new Date('2026-11-10T12:00:00Z'),
    });
    expect(report).toMatchObject({
      from: '2026-10-28',
      to: '2026-11-10',
      days: 14,
      done: 2,
      points_done: 8,
      per_week: 1,
      // A took 2 days from its start and 3 from its creation; B 6 and 7 days 3 hours.
      cycle_time: { count: 2, p50: 2, p85: 6, p95: 6 },
      lead_time: { count: 2, p50: 3, p85: 7.1, p95: 7.1 },
      review_time: { count: 2, p50: 0, p85: 1, p95: 1 },
      blocked_time: { count: 2, p50: 0, p85: 2, p95: 2 },
      wip: 1,
      velocity: [],
    });
    expect(report.weeks).toEqual([
      { week: '2026-10-26', done: 0, points: 0 },
      { week: '2026-11-02', done: 1, points: 3 },
      { week: '2026-11-09', done: 1, points: 5 },
    ]);
  });

  it('leaves out work done before the window, and work reopened since', async () => {
    const { board, a } = await flowBoard();
    board.env.set('2026-11-10T09:00:00Z');
    await board.run(ticketMove, PERSON, { id: a, to: 'in_progress' });
    const events = await board.events();
    const report = flowReport({
      histories: ticketHistories(events),
      events,
      sprints: [],
      days: 3,
      now: new Date('2026-11-10T12:00:00Z'),
    });
    // B was done on the 9th, inside the three days; A is in progress again.
    expect(report).toMatchObject({ from: '2026-11-08', done: 1, points_done: 5, wip: 2 });
  });

  it('holds the window between one day and a year', async () => {
    const { board } = await flowBoard();
    const events = await board.events();
    const report = (days: number) =>
      flowReport({
        histories: ticketHistories(events),
        events,
        sprints: [],
        days,
        now: new Date('2026-11-10T12:00:00Z'),
      });
    expect(report(0).days).toBe(1);
    expect(report(5000).days).toBe(366);
    expect(report(5000).flow).toHaveLength(366);
  });
});

describe('cumulativeFlow', () => {
  it('counts the tickets in each status at the end of each day', async () => {
    const { board } = await flowBoard();
    const events = await board.events();
    const flow = cumulativeFlow(events, at('2026-11-01T00:00:00Z'), at('2026-11-10T12:00:00Z'));
    const day = (date: string) => {
      const found = flow.find((entry) => entry.date === date);
      if (found === undefined) throw new Error(`no day ${date}`);
      const { date: _date, ...counts } = found;
      return Object.fromEntries(Object.entries(counts).filter(([, count]) => count > 0));
    };
    expect(flow).toHaveLength(10);
    expect(day('2026-11-01')).toEqual({});
    expect(day('2026-11-02')).toEqual({ todo: 4 });
    expect(day('2026-11-04')).toEqual({ todo: 2, blocked: 1, in_review: 1 });
    expect(day('2026-11-10')).toEqual({ todo: 1, in_progress: 1, done: 2 });
  });

  it('keeps archived done work in done, and drops other archived tickets', async () => {
    const { board, a, d } = await flowBoard();
    board.env.set('2026-11-10T10:00:00Z');
    await board.run(ticketArchive, PERSON, { id: a });
    await board.run(ticketArchive, PERSON, { id: d });
    const flow = cumulativeFlow(
      await board.events(),
      at('2026-11-10T00:00:00Z'),
      at('2026-11-10T12:00:00Z'),
    );
    expect(flow[0]).toMatchObject({ todo: 0, in_progress: 1, done: 2 });
  });
});

describe('dailyThroughput', () => {
  it('counts the tickets done on each day of the window, today last', async () => {
    const { board } = await flowBoard();
    const histories = ticketHistories(await board.events());
    // From the 4th to the 10th: A was done on the 5th, B on the 9th.
    expect(dailyThroughput(histories, 7, new Date('2026-11-10T12:00:00Z'))).toEqual([
      0, 1, 0, 0, 0, 1, 0,
    ]);
    expect(dailyThroughput(histories.values(), 1, new Date('2026-11-09T23:00:00Z'))).toEqual([1]);
  });
});

describe('forecast', () => {
  const now = new Date('2026-11-10T12:00:00Z');

  it('finishes on the day a steady pace says, counting today', () => {
    const result = forecast({ daily: [1, 1, 1], remaining: 3, now });
    expect(result).toMatchObject({
      remaining: 3,
      history_days: 3,
      done_in_history: 3,
      p50: { days: 2, date: '2026-11-12' },
      p80: { days: 2, date: '2026-11-12' },
      p95: { days: 2, date: '2026-11-12' },
    });
  });

  it('gives the same answer for the same seed, and a later date for a higher percentile', () => {
    const daily = [0, 2, 0, 1, 3, 0, 0, 1, 2, 0, 0, 4, 1, 0];
    const one = forecast({ daily, remaining: 20, now, seed: 42 });
    const again = forecast({ daily, remaining: 20, now, seed: 42 });
    expect(again).toEqual(one);
    if (!('p50' in one)) throw new Error('there is a pace to forecast from');
    expect(one.seed).toBe(42);
    expect(one.trials).toBe(10_000);
    expect(one.p50.days as number).toBeLessThanOrEqual(one.p80.days as number);
    expect(one.p80.days as number).toBeLessThanOrEqual(one.p95.days as number);
    // 14 days finished 14 tickets, so 20 take about 20 days at the median.
    expect(one.p50.days as number).toBeGreaterThanOrEqual(14);
    expect(one.p50.days as number).toBeLessThanOrEqual(26);
  });

  it('is stable under a fixed seed whatever else ran before it', () => {
    const daily = [0, 1, 0, 2, 1, 0, 3];
    const before = forecast({ daily, remaining: 12, now, seed: 7, trials: 2000 });
    // Draw from another generator in between: the forecast keeps its own.
    const other = seededRandom(99);
    for (let index = 0; index < 1000; index += 1) other();
    expect(forecast({ daily, remaining: 12, now, seed: 7, trials: 2000 })).toEqual(before);
  });

  it('gives the chance of finishing by a date, such as a sprint’s end', () => {
    // Three a day for three: done today at the earliest, on the 12th at the latest.
    const steady = { daily: [1, 1, 1], remaining: 3, now };
    expect(forecast({ ...steady, by: '2026-11-12' })).toMatchObject({
      by: { date: '2026-11-12', chance: 1 },
    });
    expect(forecast({ ...steady, by: '2026-11-11' })).toMatchObject({
      by: { date: '2026-11-11', chance: 0 },
    });
    // A day past gives no chance; half the days finish one, so one ticket today is a coin toss.
    expect(forecast({ ...steady, by: '2026-11-01' })).toMatchObject({ by: { chance: 0 } });
    const coin = forecast({ daily: [0, 1], remaining: 1, now, seed: 3, by: '2026-11-10' });
    if (!('by' in coin) || coin.by === undefined) throw new Error('a date was asked about');
    expect(coin.by.chance).toBeGreaterThan(0.45);
    expect(coin.by.chance).toBeLessThan(0.55);
    expect(forecast(steady)).not.toHaveProperty('by');
  });

  it('says why it cannot forecast with nothing left or no pace', () => {
    expect(forecast({ daily: [1, 2], remaining: 0, now })).toEqual({
      remaining: 0,
      history_days: 2,
      done_in_history: 3,
      cannot: 'Nothing is left to do, so there is nothing to forecast.',
    });
    expect(forecast({ daily: [0, 0, 0], remaining: 4, now })).toMatchObject({
      cannot: 'No ticket was done in the last 3 days, so there is no pace to forecast from.',
    });
    expect(forecast({ daily: [0], remaining: 4, now })).toMatchObject({
      cannot: 'No ticket was done in the last 1 day, so there is no pace to forecast from.',
    });
  });

  it('gives no date for a share of trials that never finished', () => {
    // One day in a thousand finishes a ticket: most trials run out of days first.
    const daily = [1, ...new Array<number>(999).fill(0)];
    const result = forecast({ daily, remaining: 50, now, trials: 200 });
    if (!('p95' in result)) throw new Error('there is a pace to forecast from');
    expect(result.p95).toEqual({ days: null, date: null });
  });
});

describe('seededRandom', () => {
  it('gives the same numbers in [0, 1) for the same seed', () => {
    const a = seededRandom(1);
    const b = seededRandom(1);
    const first = Array.from({ length: 5 }, a);
    expect(Array.from({ length: 5 }, b)).toEqual(first);
    expect(first.every((value) => value >= 0 && value < 1)).toBe(true);
    expect(Array.from({ length: 5 }, seededRandom(2))).not.toEqual(first);
  });
});
