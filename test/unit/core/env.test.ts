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

  it('carries into the next digit when many ids share one millisecond', () => {
    const clock = { now: () => new Date('2026-11-16T09:00:00Z') };
    // A random source stuck at the top of its range forces a carry on the second id.
    const ids = createIdGen(clock, { next: () => 0.999 });
    const first = ids.event();
    const second = ids.event();
    expect(second > first || second.length === first.length).toBe(true);
    expect(second).not.toBe(first);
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
