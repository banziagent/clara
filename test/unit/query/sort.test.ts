import { describe, expect, it } from 'vitest';
import type { Ticket } from '../../../library/model/types.js';
import { QUERY_SORT_KEYS, runQuery, sortTickets } from '../../../library/query/index.js';
import { BOARD, context, parsed, running, ticket } from './board.js';

/*
 * What the board holds for each sort key (see board.ts):
 *
 * id  pri  rank  pts  status       type   assignee      sprint  due    title
 * 1   p0   a     5    todo         bug    agent:claude  S2      11-20  Login form rejects valid emails
 * 2   p1   b     3    in_progress  story  agent:codex   S2      -      Write the onboarding guide
 * 3   p2   c     3    todo         task   agent:claude  S2      -      Rename the settings page
 * 4   p1   d     -    backlog      epic   -             -       -      Sign-in
 * 5   p3   e     8    blocked      bug    agent:claude  S1      11-10  Login form loses focus
 * 6   p2   f     2    done         chore  ada           S2      11-05  Upgrade the linter
 * 7   p2   g     -    in_review    spike  -             -       -      Try passkeys
 * 8   p1   h     5    in_progress  bug    Ada           S2      12-05  Password reset mail is slow
 */

describe('the default order', () => {
  it('is priority, then rank, then ticket number', () => {
    expect(running('')).toEqual([1, 2, 4, 8, 3, 6, 7, 5]);
    expect(running('type:bug')).toEqual([1, 8, 5]);
  });

  it('breaks a tie in priority by rank, and a tie in rank by number', () => {
    const tickets = [
      ticket(12, { rank: 'b' }),
      ticket(3, { rank: 'b' }),
      ticket(7, { rank: 'a' }),
      ticket(9, { rank: 'z', priority: 'p0' }),
    ];
    expect(running('', tickets)).toEqual([9, 7, 3, 12]);
  });

  it('compares ranks as plain strings', () => {
    const tickets = [
      ticket(1, { rank: 'a' }),
      ticket(2, { rank: 'Z' }),
      ticket(3, { rank: 'aa' }),
      ticket(4, { rank: 'B' }),
      ticket(5, { rank: '0|b' }),
    ];
    expect(running('', tickets)).toEqual([5, 4, 2, 1, 3]);
    expect(running('sort:-rank', tickets)).toEqual([3, 1, 2, 4, 5]);
  });

  it('keeps the input order of tickets that are equal on everything', () => {
    const first = ticket(1, { title: 'first' });
    const second = ticket(1, { title: 'second' });
    expect(sortTickets([first, second], []).map((one) => one.title)).toEqual(['first', 'second']);
    expect(sortTickets([second, first], []).map((one) => one.title)).toEqual(['second', 'first']);
    const byPoints = [{ key: 'points', descending: true }] as const;
    expect(sortTickets([second, first], byPoints)[0]).toBe(second);
  });
});

describe('sort:', () => {
  it.each([
    ['sort:priority', [1, 2, 4, 8, 3, 6, 7, 5]],
    ['sort:-priority', [5, 3, 6, 7, 2, 4, 8, 1]],
    ['sort:-priority,-rank', [5, 7, 6, 3, 8, 4, 2, 1]],
    ['sort:rank', [1, 2, 3, 4, 5, 6, 7, 8]],
    ['sort:-rank', [8, 7, 6, 5, 4, 3, 2, 1]],
    ['sort:id', [1, 2, 3, 4, 5, 6, 7, 8]],
    ['sort:-id', [8, 7, 6, 5, 4, 3, 2, 1]],
    ['sort:title', [5, 1, 8, 3, 4, 7, 6, 2]],
    ['sort:-title', [2, 6, 7, 4, 3, 8, 1, 5]],
    ['sort:status', [4, 1, 3, 2, 8, 5, 7, 6]],
    ['sort:-status', [6, 7, 5, 2, 8, 1, 3, 4]],
    ['sort:type', [4, 2, 3, 1, 8, 5, 6, 7]],
    ['sort:-type', [7, 6, 1, 8, 5, 3, 2, 4]],
    ['sort:created', [4, 1, 8, 6, 7, 5, 2, 3]],
    ['sort:updated', [4, 5, 3, 7, 6, 1, 2, 8]],
    ['sort:-updated', [8, 2, 1, 6, 7, 3, 5, 4]],
    ['sort:type,-updated', [4, 2, 3, 8, 1, 5, 6, 7]],
    ['sort:status,-points', [4, 1, 3, 8, 2, 5, 7, 6]],
    ['SORT:Rank', [1, 2, 3, 4, 5, 6, 7, 8]],
    ['sort=-rank', [8, 7, 6, 5, 4, 3, 2, 1]],
  ])('%s', (query, expected) => {
    expect(running(query)).toEqual(expected);
  });

  it.each([
    // Without points: 4 and 7. Without a due date: 2 3 4 7. And so on.
    ['sort:points', [6, 2, 3, 1, 8, 5, 4, 7]],
    ['sort:-points', [5, 1, 8, 2, 3, 6, 4, 7]],
    ['sort:due', [6, 5, 1, 8, 2, 4, 3, 7]],
    ['sort:-due', [8, 1, 5, 6, 2, 4, 3, 7]],
    ['sort:started', [6, 2, 8, 1, 4, 3, 7, 5]],
    ['sort:-started', [8, 2, 6, 1, 4, 3, 7, 5]],
    ['sort:completed', [6, 1, 2, 4, 8, 3, 7, 5]],
    ['sort:-completed', [6, 1, 2, 4, 8, 3, 7, 5]],
    ['sort:assignee', [8, 6, 1, 3, 5, 2, 4, 7]],
    ['sort:-assignee', [2, 1, 3, 5, 8, 6, 4, 7]],
    ['sort:sprint', [5, 1, 2, 8, 3, 6, 4, 7]],
    ['sort:-sprint', [1, 2, 8, 3, 6, 5, 4, 7]],
  ])('%s puts tickets without the value last', (query, expected) => {
    expect(running(query)).toEqual(expected);
  });

  it('orders ids and sprints by number, not as text', () => {
    const tickets = [
      ticket(10, { sprint: 'S10' }),
      ticket(9, { sprint: 'S9' }),
      ticket(100, { sprint: 'S2' }),
      ticket(2, { sprint: 'later' }),
    ];
    expect(running('sort:id', tickets)).toEqual([2, 9, 10, 100]);
    expect(running('sort:sprint', tickets)).toEqual([100, 9, 10, 2]);
    expect(running('sort:-sprint', tickets)).toEqual([10, 9, 100, 2]);
  });

  it('orders titles and assignees without regard to case', () => {
    const tickets = [
      ticket(1, { title: 'banana', assignee: 'Zed' }),
      ticket(2, { title: 'Apple', assignee: 'amy' }),
      ticket(3, { title: 'cherry', assignee: 'Bo' }),
    ];
    expect(running('sort:title', tickets)).toEqual([2, 1, 3]);
    expect(running('sort:assignee', tickets)).toEqual([2, 3, 1]);
  });

  it('puts a date that cannot be read last, like a missing one', () => {
    const tickets = [
      ticket(1, { due: 'soon' }),
      ticket(2, { due: '2026-12-01' }),
      ticket(3),
      ticket(4, { due: '2026-11-01' }),
    ];
    expect(running('sort:due', tickets)).toEqual([4, 2, 1, 3]);
    expect(running('sort:-due', tickets)).toEqual([2, 4, 1, 3]);
  });

  it('has a rule for every sort key', () => {
    for (const key of QUERY_SORT_KEYS) {
      const up = running(`sort:${key}`);
      const down = running(`sort:-${key}`);
      expect([...up].sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect([...down].sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    }
  });

  it('gives the same order whatever order the tickets come in', () => {
    const reversed = [...BOARD].reverse();
    const rotated = [...BOARD.slice(3), ...BOARD.slice(0, 3)];
    for (const key of QUERY_SORT_KEYS) {
      for (const query of [`sort:${key}`, `sort:-${key}`]) {
        expect(running(query, reversed)).toEqual(running(query));
        expect(running(query, rotated)).toEqual(running(query));
      }
    }
  });
});

describe('sortTickets', () => {
  it('returns a new array and leaves the input as it was', () => {
    const input = [...BOARD].reverse();
    const before = [...input];
    const sorted = sortTickets(input, [{ key: 'rank', descending: false }]);
    expect(sorted).not.toBe(input);
    expect(input).toEqual(before);
    expect(sorted).toEqual(BOARD);
    expect(sorted[0]).toBe(BOARD[0]);
  });

  it('returns an empty array for no tickets', () => {
    expect(sortTickets([], [])).toEqual([]);
    expect(sortTickets([], [{ key: 'due', descending: true }])).toEqual([]);
  });

  it('keeps whatever else the tickets carry', () => {
    interface Row extends Ticket {
      path: string;
    }
    const rows: Row[] = [
      { ...ticket(2), path: 'tickets/GEN-2.md' },
      { ...ticket(1), path: 'tickets/GEN-1.md' },
    ];
    const sorted: Row[] = sortTickets(rows, []);
    expect(sorted.map((row) => row.path)).toEqual(['tickets/GEN-1.md', 'tickets/GEN-2.md']);
  });
});

describe('limit:', () => {
  it.each([
    ['limit:3', [1, 2, 4]],
    ['limit:1', [1]],
    ['limit:8', [1, 2, 4, 8, 3, 6, 7, 5]],
    ['limit:100', [1, 2, 4, 8, 3, 6, 7, 5]],
    ['type:bug limit:1', [1]],
    ['sort:-rank limit:2', [8, 7]],
    ['limit:2 type:bug sort:-priority', [5, 8]],
    ['LIMIT=2 type:bug', [1, 8]],
    ['type:epic limit:5', [4]],
    ['id:99 limit:5', []],
  ])('%s', (query, expected) => {
    expect(running(query)).toEqual(expected);
  });

  it('cuts after sorting, so it keeps the first tickets of the order asked for', () => {
    expect(running('sort:-points limit:3')).toEqual([5, 1, 8]);
    expect(running('sort:points limit:3')).toEqual([6, 2, 3]);
  });
});

describe('runQuery', () => {
  it('filters, sorts and cuts, and returns the very tickets it was given', () => {
    const query = parsed('(type:bug or label:urgent) sort:-priority,rank limit:3');
    const result = runQuery(query, BOARD, context());
    expect(result).toEqual([BOARD[4], BOARD[5], BOARD[7]]);
    expect(result[0]).toBe(BOARD[4]);
  });

  it('leaves the input as it was', () => {
    const input = [...BOARD].reverse();
    const before = [...input];
    runQuery(parsed('sort:rank limit:2'), input, context());
    expect(input).toEqual(before);
  });

  it('returns every ticket in the default order for an empty query', () => {
    const result = runQuery(parsed(''), [...BOARD].reverse(), context());
    expect(result.map((one) => one.id)).toEqual([
      'GEN-1',
      'GEN-2',
      'GEN-4',
      'GEN-8',
      'GEN-3',
      'GEN-6',
      'GEN-7',
      'GEN-5',
    ]);
  });
});
