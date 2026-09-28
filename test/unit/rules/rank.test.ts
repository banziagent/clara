import { describe, expect, it } from 'vitest';
import {
  compareRank,
  isUsableRank,
  lastRank,
  MAX_RANK_LENGTH,
  rankAfter,
  rankBefore,
  rankBetween,
  spacedRanks,
} from '../../../library/rules/rank.js';
import { makeTicket } from '../../helpers/factory.js';
import { fc } from '../../helpers/property.js';

const chars = (text: string) => fc.constantFrom(...text);

/** A rank new ranks can be made next to: base 36, not ending in zero. */
const usable = fc
  .string({ unit: chars('0123456789abcdefghijklmnopqrstuvwxyz'), minLength: 1, maxLength: 12 })
  .filter((rank) => !rank.endsWith('0'));

describe('ranks', () => {
  it('gives the first ticket the middle of the space', () => {
    expect(rankAfter()).toBe('i001');
    expect(rankAfter('')).toBe('i001');
    expect(rankBetween()).toBe('i001');
  });

  it('steps a short counter at the ends, so appending never makes ranks longer', () => {
    expect(rankAfter('i001')).toBe('i009');
    expect(rankBefore('i001')).toBe('hzzt');
    let rank = rankAfter() as string;
    for (let i = 0; i < 10_000; i++) rank = rankAfter(rank) as string;
    expect(rank).toHaveLength(4);
    for (let i = 0; i < 50_000; i++) rank = rankBefore(rank) as string;
    expect(rank).toHaveLength(4);
  });

  it('takes the midpoint between two neighbours', () => {
    expect(rankBetween('i001', 'i009')).toBe('i005');
    expect(rankBetween('i001', 'i002')).toBe('i001i');
    expect(rankBetween('a', 'b')).toBe('ai');
    expect(rankBetween('az', 'b')).toBe('azi');
    expect(rankBetween('a1', 'a11')).toBe('a10i');
  });

  it('goes to the start and to the end when a neighbour is missing', () => {
    expect(rankBetween(undefined, 'i001')).toBe('hzzt');
    expect(rankBetween('', 'i001')).toBe('hzzt');
    expect(rankBetween('i001', undefined)).toBe('i009');
  });

  it('keeps going past the ends of the counter', () => {
    expect(rankAfter('zzzz')).toBe('zzzzi');
    expect(rankAfter('zzzy')).toBe('zzzz');
    expect(rankBefore('0001')).toBe('0000i');
    expect(rankBefore('0008')).toBe('0004');
    expect(rankBefore('0000i')).toBe('00009');
  });

  it('skips counters that end in zero', () => {
    // i00s + 8 would be i010.
    expect(rankAfter('i00s')).toBe('i011');
    // i018 - 8 would be i010.
    expect(rankBefore('i018')).toBe('i00z');
  });

  it('reads a short hand-written rank as the start of a counter', () => {
    expect(rankAfter('a')).toBe('a008');
    expect(rankBefore('b')).toBe('azzs');
    expect((rankAfter('a') as string) > 'a').toBe(true);
    expect((rankBefore('b') as string) < 'b').toBe(true);
  });

  it('says when there is no room', () => {
    expect(rankBetween('i001', 'i001')).toBeUndefined();
    expect(rankBetween('i009', 'i001')).toBeUndefined();
    expect(rankBetween('a', 'a0')).toBeUndefined();
    expect(rankBetween('a0', 'b')).toBeUndefined();
    expect(rankBetween('A', 'b')).toBeUndefined();
    expect(rankBefore('')).toBeUndefined();
    expect(rankBefore('a0')).toBeUndefined();
    expect(rankAfter('a0')).toBeUndefined();
    const long = 'z'.repeat(MAX_RANK_LENGTH);
    expect(rankAfter(long)).toBeUndefined();
    expect(
      rankBetween(`${'a'.repeat(MAX_RANK_LENGTH - 1)}1`, `${'a'.repeat(MAX_RANK_LENGTH - 1)}2`),
    ).toBeUndefined();
    expect(rankBefore(`${'0'.repeat(MAX_RANK_LENGTH - 1)}1`)).toBeUndefined();
  });

  it('knows a usable rank', () => {
    expect(isUsableRank('i001')).toBe(true);
    expect(isUsableRank('')).toBe(true);
    expect(isUsableRank('i010')).toBe(false);
    expect(isUsableRank('I001')).toBe(false);
    expect(isUsableRank('z'.repeat(MAX_RANK_LENGTH + 1))).toBe(false);
  });

  it('spaces a whole column out evenly', () => {
    expect(spacedRanks(0)).toEqual([]);
    expect(spacedRanks(3)).toEqual(['hzzt', 'i001', 'i009']);
    const many = spacedRanks(10_000);
    expect(new Set(many).size).toBe(10_000);
    expect([...many].sort()).toEqual(many);
    expect(many.every((rank) => rank.length === 4 && isUsableRank(rank))).toBe(true);
    // A column larger than half the space still starts above zero.
    expect(spacedRanks(250_000)[0]).toBe('0008');
  });

  it('orders tickets by rank, then by number', () => {
    const tickets = [
      makeTicket({ id: 'GEN-10', rank: 'i001' }),
      makeTicket({ id: 'GEN-2', rank: 'i001' }),
      makeTicket({ id: 'GEN-3', rank: 'a' }),
      makeTicket({ id: 'GEN-4', rank: '' }),
    ];
    expect(tickets.sort(compareRank).map((ticket) => ticket.id)).toEqual([
      'GEN-4',
      'GEN-3',
      'GEN-2',
      'GEN-10',
    ]);
  });

  it('finds the last rank of a column', () => {
    expect(lastRank([])).toBeUndefined();
    expect(
      lastRank([
        makeTicket({ rank: 'i001' }),
        makeTicket({ rank: 'i009' }),
        makeTicket({ rank: '' }),
      ]),
    ).toBe('i009');
  });
});

describe('rank properties', () => {
  it('a rank between two others sorts strictly between them', () => {
    fc.assert(
      fc.property(usable, usable, (x, y) => {
        fc.pre(x !== y);
        const [low, high] = x < y ? [x, y] : [y, x];
        const middle = rankBetween(low, high) as string;
        expect(low < middle && middle < high).toBe(true);
        expect(isUsableRank(middle)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it('a rank after sorts after, and a rank before sorts before', () => {
    fc.assert(
      fc.property(usable, (rank) => {
        const after = rankAfter(rank) as string;
        expect(after > rank).toBe(true);
        expect(isUsableRank(after)).toBe(true);
        const before = rankBefore(rank) as string;
        expect(before < rank).toBe(true);
        expect(isUsableRank(before)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it('any run of drops keeps the column in strict order', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(), { minLength: 1, maxLength: 200 }), (drops) => {
        const column: string[] = [];
        for (const drop of drops) {
          const at = drop % (column.length + 1);
          const rank = rankBetween(column[at - 1], column[at]) as string;
          column.splice(at, 0, rank);
        }
        expect([...column].sort()).toEqual(column);
        expect(new Set(column).size).toBe(column.length);
      }),
    );
  });

  it('three hundred drops into the same gap run out of room instead of breaking the order', () => {
    let low = 'i001';
    const high = 'i002';
    let drops = 0;
    for (;;) {
      const middle = rankBetween(low, high);
      if (middle === undefined) break;
      expect(low < middle && middle < high).toBe(true);
      low = middle;
      drops += 1;
    }
    expect(drops).toBeGreaterThan(250);
    expect(low.length).toBeLessThanOrEqual(MAX_RANK_LENGTH);
  });
});
