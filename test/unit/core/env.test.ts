import { describe, expect, it } from 'vitest';
import {
  createIdGen,
  cryptoRandom,
  fixedEnv,
  isoDate,
  isoSeconds,
  seededRandom,
  systemEnv,
} from '../../../library/env.js';

describe('deterministic environment', () => {
  it('produces the same random sequence for the same seed', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const c = seededRandom(43);
    const first = [a.next(), a.next(), a.next()];
    expect([b.next(), b.next(), b.next()]).toEqual(first);
    expect([c.next(), c.next(), c.next()]).not.toEqual(first);
    for (const n of first) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });

  it('moves a fixed clock forward on every read', () => {
    const env = fixedEnv({ start: '2026-11-16T09:00:00Z', stepMs: 1000 });
    expect(isoSeconds(env.clock.now())).toBe('2026-11-16T09:00:00Z');
    expect(isoSeconds(env.clock.now())).toBe('2026-11-16T09:00:01Z');
    env.advance(60_000);
    expect(isoSeconds(env.clock.now())).toBe('2026-11-16T09:01:02Z');
    env.set('2027-01-01T00:00:00Z');
    expect(isoDate(env.clock.now())).toBe('2027-01-01');
  });

  it('makes the same ids for the same seed and start', () => {
    const a = fixedEnv({ seed: 7 });
    const b = fixedEnv({ seed: 7 });
    expect(a.ids.event()).toBe(b.ids.event());
    expect(a.ids.run()).toBe(b.ids.run());
    expect(a.ids.run()).toMatch(/^r_[0-9a-f]{6}$/);
  });

  it('makes event ids that are 26 characters and sort in the order they were made', () => {
    const env = fixedEnv({ stepMs: 0 });
    const ids = Array.from({ length: 200 }, () => env.ids.event());
    expect(new Set(ids).size).toBe(200);
    expect([...ids].sort()).toEqual(ids);
    for (const id of ids) expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('keeps ids in order when the random part of a millisecond runs out', () => {
    const clock = { now: () => new Date('2026-11-16T09:00:00Z') };
    // A random source stuck at the top of its range leaves no room to add one, so the
    // second id has to borrow the next millisecond.
    const ids = createIdGen(clock, { next: () => 0.999 });
    const first = ids.event();
    const second = ids.event();
    const third = ids.event();
    expect(first.endsWith('ZZZZZZZZZZZZZZZZ')).toBe(true);
    expect(second > first).toBe(true);
    expect(third > second).toBe(true);
  });

  it('carries into the next digit within one millisecond', () => {
    const clock = { now: () => new Date('2026-11-16T09:00:00Z') };
    // Tail digits: fifteen zeros and one 31, so adding one must carry.
    const digits = [...Array.from({ length: 15 }, () => 0), 31 / 32 + 0.001];
    let at = 0;
    const ids = createIdGen(clock, { next: () => digits[at++ % digits.length] as number });
    const first = ids.event();
    const second = ids.event();
    expect(first.slice(10)).toBe('000000000000000Z');
    expect(second.slice(10)).toBe('0000000000000010');
    expect(second.slice(0, 10)).toBe(first.slice(0, 10));
  });

  it('keeps ids in order when the clock steps back', () => {
    const env = fixedEnv({ start: '2026-11-16T09:00:00Z', stepMs: 1000 });
    const before = env.ids.event();
    env.set('2026-11-16T08:00:00Z');
    const after = env.ids.event();
    const later = env.ids.event();
    expect(after > before).toBe(true);
    expect(later > after).toBe(true);
  });

  it('makes an id after one from a clock that runs ahead, and keeps going from there', () => {
    const env = fixedEnv({ start: '2026-11-16T09:00:00Z', stepMs: 1000 });
    const ahead = fixedEnv({ start: '2026-11-16T10:00:00Z', seed: 9 }).ids.event();
    const first = env.ids.event(ahead);
    const second = env.ids.event();
    expect(first > ahead).toBe(true);
    expect(first.slice(0, 10)).toBe(ahead.slice(0, 10));
    expect(second > first).toBe(true);
  });

  it('ignores an id it is told to follow when it is already past it, or is not an id', () => {
    const env = fixedEnv({ start: '2026-11-16T09:00:00Z', stepMs: 1000 });
    const twin = fixedEnv({ start: '2026-11-16T09:00:00Z', stepMs: 1000 });
    const behind = fixedEnv({ start: '2026-11-16T08:00:00Z', seed: 9 }).ids.event();
    expect(env.ids.event(behind)).toBe(twin.ids.event());
    expect(env.ids.event('not-an-id')).toBe(twin.ids.event());
  });

  it('borrows the next millisecond to follow an id at the top of its own', () => {
    const top = { next: () => 0.999 };
    const ahead = createIdGen({ now: () => new Date('2026-11-16T10:00:00Z') }, top);
    const last = ahead.event();
    expect(last.endsWith('Z'.repeat(16))).toBe(true);
    const ids = createIdGen({ now: () => new Date('2026-11-16T09:00:00Z') }, { next: () => 0 });
    const id = ids.event(last);
    expect(id > last).toBe(true);
    // The next millisecond, just as the faster clock would have used.
    expect(id.slice(0, 10)).toBe(ahead.event().slice(0, 10));
  });

  it('refuses a start time that is not a date', () => {
    expect(() => fixedEnv({ start: 'yesterday' })).toThrow(/not a date/);
    expect(() => fixedEnv().set('never')).toThrow(/not a date/);
  });

  it('offers a real clock and real randomness for production', () => {
    const env = systemEnv();
    expect(Math.abs(env.clock.now().getTime() - Date.now())).toBeLessThan(5000);
    const value = cryptoRandom().next();
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
    expect(env.ids.event()).toHaveLength(26);
  });
});
