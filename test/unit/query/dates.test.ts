import { describe, expect, it } from 'vitest';
import { BOARD, context, matching, parsed, ticket } from './board.js';

/*
 * "Now" is 2026-11-16T12:00Z. The moments on the board:
 *
 * id  created       updated       started       completed     due
 * 1   11-01 09:00   11-15 10:00   -             -             11-20
 * 2   11-02 09:00   11-16 08:00   11-14 08:00   -             -
 * 3   11-03 09:00   11-03 09:00   -             -             -
 * 4   09-20 09:00   10-01 09:00   -             -             -
 * 5   11-01 09:00   11-01 09:00   -             -             11-10
 * 6   11-01 09:00   11-12 15:00   11-11 09:00   11-12 15:00   11-05
 * 7   11-01 09:00   11-10 09:00   -             -             -
 * 8   11-01 09:00   11-16 11:00   11-16 09:00   -             12-05
 */

describe('a date is the whole UTC day', () => {
  it.each([
    ['updated:2026-11-16', [2, 8]],
    ['updated=2026-11-15', [1]],
    ['updated<2026-11-16', [1, 3, 4, 5, 6, 7]],
    ['updated<=2026-11-15', [1, 3, 4, 5, 6, 7]],
    ['updated<=2026-11-16', [1, 2, 3, 4, 5, 6, 7, 8]],
    ['updated>2026-11-15', [2, 8]],
    ['updated>=2026-11-15', [1, 2, 8]],
    ['updated>2026-11-16', []],
    ['created:2026-11-01,2026-11-03', [1, 3, 5, 6, 7, 8]],
    ['created<2026-10-01', [4]],
    ['started>=2026-11-14', [2, 8]],
    ['completed:2026-11-12', [6]],
    ['due:2026-11-20', [1]],
    ['due<2026-12-01', [1, 5, 6]],
    ['due<=2026-11-20', [1, 5, 6]],
    ['due>2026-11-20', [8]],
    ['due>=2026-11-20', [1, 8]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });
});

describe('a date and time is as wide as it is precise', () => {
  it.each([
    ['updated:2026-11-16T08:00Z', [2]],
    ['updated:2026-11-16T08:00', [2]],
    ['updated:2026-11-16t08:00z', [2]],
    ['updated:2026-11-16T08:00:00Z', [2]],
    ['updated:2026-11-16T08:00:01Z', []],
    ['updated:2026-11-16T08:00:00.000Z', [2]],
    ['updated:2026-11-16T08:00:00.5Z', []],
    ['updated:2026-11-16T10:00+02:00', [2]],
    ['updated:2026-11-16T03:00-05:00', [2]],
    ['updated<2026-11-16T08:00Z', [1, 3, 4, 5, 6, 7]],
    ['updated<=2026-11-16T08:00Z', [1, 2, 3, 4, 5, 6, 7]],
    ['updated>2026-11-16T08:00Z', [8]],
    ['updated>=2026-11-16T08:00Z', [2, 8]],
    ['updated>=2026-11-16T09:00Z', [8]],
    ['due>=2026-11-20T00:00Z', [1, 8]],
    ['due>2026-11-20T00:00Z', [8]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('reads the parts of a second down to the millisecond', () => {
    const tickets = [
      ticket(1, { updated: '2026-11-16T08:00:00.250Z' }),
      ticket(2, { updated: '2026-11-16T08:00:00.251Z' }),
    ];
    expect(matching('updated:2026-11-16T08:00:00.25Z', tickets)).toEqual([1]);
    expect(matching('updated:2026-11-16T08:00:00.2509Z', tickets)).toEqual([1]);
    expect(matching('updated:2026-11-16T08:00:00Z', tickets)).toEqual([1, 2]);
    expect(matching('updated>2026-11-16T08:00:00.250Z', tickets)).toEqual([2]);
  });
});

describe('today', () => {
  it.each([
    ['updated:today', [2, 8]],
    ['updated:TODAY', [2, 8]],
    ['updated<today', [1, 3, 4, 5, 6, 7]],
    ['started>=today', [8]],
    ['due<today', [5, 6]],
    ['due>today', [1, 8]],
    ['due:today', []],
    ['created<=today', [1, 2, 3, 4, 5, 6, 7, 8]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('is the UTC day of the moment in the context', () => {
    const lateOnThe20th = context({ now: new Date('2026-11-20T23:59:59.999Z') });
    expect(matching('due:today', BOARD, lateOnThe20th)).toEqual([1]);
    const midnight = context({ now: new Date('2026-11-17T00:00:00.000Z') });
    expect(matching('updated:today', BOARD, midnight)).toEqual([]);
    expect(matching('updated<today', BOARD, midnight)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('is looked up when the query is compiled, not when it is parsed', () => {
    const query = parsed('updated:today');
    expect(query.filter).toMatchObject({ values: [{ kind: 'keyword', text: 'today' }] });
  });
});

describe('a duration measures the age of a ticket', () => {
  it.each([
    ['updated<7d', [1, 2, 6, 7, 8]],
    ['updated<1w', [1, 2, 6, 7, 8]],
    ['updated>7d', [3, 4, 5]],
    ['updated>=7d', [3, 4, 5]],
    ['updated<5h', [2, 8]],
    ['updated<1h', []],
    ['updated<=1h', [8]],
    ['updated<=60m', [8]],
    ['updated<61m', [8]],
    ['updated>=1h', [1, 2, 3, 4, 5, 6, 7, 8]],
    ['updated>1h', [1, 2, 3, 4, 5, 6, 7]],
    ['created>30d', [4]],
    ['created<16d', [1, 2, 3, 5, 6, 7, 8]],
    ['started<3d', [2, 8]],
    ['started>3d', [6]],
    ['completed<1w', [6]],
    ['completed>1w', []],
    ['updated<0d', []],
    ['updated<007d', [1, 2, 6, 7, 8]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('never matches a ticket that does not have the field', () => {
    expect(matching('started>0m')).toEqual([2, 6, 8]);
    expect(matching('started<1000w')).toEqual([2, 6, 8]);
    expect(matching('-started>0m')).toEqual([1, 3, 4, 5, 7]);
    expect(matching('completed>=0m')).toEqual([6]);
    expect(matching('due<=2099-01-01')).toEqual([1, 5, 6, 8]);
    expect(matching('started:today,2026-11-14')).toEqual([2, 8]);
  });

  it('counts a moment in the future as a negative age', () => {
    const tickets = [ticket(1, { updated: '2026-11-17T12:00:00.000Z' })];
    expect(matching('updated<1h', tickets)).toEqual([1]);
    expect(matching('updated>=0m', tickets)).toEqual([]);
  });
});

describe('a duration on due measures the time left', () => {
  // From noon on the 16th: 3.5 days to the 20th, 18.5 days to 5 December,
  // and the 10th and the 5th are 6.5 and 11.5 days in the past.
  it.each([
    ['due<7d', [1, 5, 6]],
    ['due<=4d', [1, 5, 6]],
    ['due<3d', [5, 6]],
    ['due<84h', [5, 6]],
    ['due<=84h', [1, 5, 6]],
    ['due<0d', [5, 6]],
    ['due>7d', [8]],
    ['due>=3d', [1, 8]],
    ['due>0d', [1, 8]],
    ['due>3w', []],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('counts from the first moment of the due day', () => {
    const dueToday = [ticket(1, { due: '2026-11-16' })];
    expect(matching('due<0d', dueToday)).toEqual([1]);
    expect(matching('due:today', dueToday)).toEqual([1]);
    expect(matching('is:overdue', dueToday)).toEqual([]);
  });
});

describe('is:overdue', () => {
  it('is true once the due day has ended and the ticket is not done', () => {
    // 5 was due on the 10th. 6 was due on the 5th and is done. 1 is due on the 20th.
    expect(matching('is:overdue')).toEqual([5]);
    const endOfThe20th = context({ now: new Date('2026-11-20T23:59:59.999Z') });
    expect(matching('is:overdue', BOARD, endOfThe20th)).toEqual([5]);
    const startOfThe21st = context({ now: new Date('2026-11-21T00:00:00.000Z') });
    expect(matching('is:overdue', BOARD, startOfThe21st)).toEqual([1, 5]);
  });
});
