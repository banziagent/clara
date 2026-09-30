/**
 * The deterministic core (C4.4). Time, ids and randomness are injected everywhere so the
 * same rules give the same answer in a test, a replay and production. Nothing in this file
 * imports a Node built-in: it runs in a browser and a GitHub Action as well.
 */
import { fail } from './errors.js';

export interface Clock {
  now(): Date;
}

/** A source of numbers in [0, 1). */
export interface Random {
  next(): number;
}

export interface IdGen {
  /**
   * A sortable id for an event: a ULID. Given `after`, the id sorts after it even when that
   * id came from a clock ahead of this one, so an event never lands before one already seen.
   */
  event(after?: string): string;
  /** A short id for a run, such as `r_8f2c1a`. */
  run(): string;
}

export interface Env {
  clock: Clock;
  random: Random;
  ids: IdGen;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** A ULID in its canonical, upper-case form. The first character keeps it within 48 bits of time. */
export const ULID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/** Mulberry32: small, fast, and good enough for simulations and test data. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/** Randomness from the platform's crypto source, which exists in Node, Bun and browsers. */
export function cryptoRandom(): Random {
  const buffer = new Uint32Array(1);
  return {
    next() {
      globalThis.crypto.getRandomValues(buffer);
      return (buffer[0] as number) / 4294967296;
    },
  };
}

function encodeTime(ms: number): string {
  let out = '';
  let rest = Math.max(0, Math.floor(ms));
  for (let i = 0; i < 10; i++) {
    out = CROCKFORD.charAt(rest % 32) + out;
    rest = Math.floor(rest / 32);
  }
  return out;
}

/**
 * ULIDs that never go backwards. Two ids made in the same millisecond still sort in the
 * order they were made, and so do ids made after the clock steps back (a time sync, or a
 * test that rewinds). That keeps the activity log stable under replay.
 */
export function createIdGen(clock: Clock, random: Random): IdGen {
  let lastMs = -1;
  let lastTail: number[] = [];
  const freshTail = () => Array.from({ length: 16 }, () => Math.floor(random.next() * 32));
  /** Adds one to the random part, carrying leftwards. False when every digit was at its top. */
  const increment = (): boolean => {
    for (let i = lastTail.length - 1; i >= 0; i--) {
      const digit = (lastTail[i] as number) + 1;
      if (digit < 32) {
        lastTail[i] = digit;
        return true;
      }
      lastTail[i] = 0;
    }
    return false;
  };
  const encode = () => encodeTime(lastMs) + lastTail.map((d) => CROCKFORD.charAt(d)).join('');
  const next = () => {
    if (!increment()) {
      // The random part is exhausted for this millisecond: borrow the next one.
      lastMs += 1;
      lastTail = freshTail();
    }
  };
  return {
    event(after) {
      const ms = clock.now().getTime();
      if (ms > lastMs) {
        lastMs = ms;
        lastTail = freshTail();
      } else next();
      if (after !== undefined && ULID.test(after) && encode() <= after) {
        // Carry on from the later id, as if this clock had been there all along.
        const digits = [...after].map((char) => CROCKFORD.indexOf(char));
        lastMs = digits.slice(0, 10).reduce((total, digit) => total * 32 + digit, 0);
        lastTail = digits.slice(10);
        next();
      }
      return encode();
    },
    run() {
      let out = 'r_';
      for (let i = 0; i < 6; i++) out += '0123456789abcdef'.charAt(Math.floor(random.next() * 16));
      return out;
    },
  };
}

export function systemEnv(): Env {
  const clock: Clock = { now: () => new Date() };
  const random = cryptoRandom();
  return { clock, random, ids: createIdGen(clock, random) };
}

export interface FixedEnv extends Env {
  /** Move the clock forward. */
  advance(ms: number): void;
  /** Jump to a moment. */
  set(iso: string): void;
}

/**
 * A fully deterministic environment for tests, the demo and replays. Every read of the
 * clock moves it forward by `stepMs`, so consecutive events get distinct, ordered times.
 */
export function fixedEnv(
  options: { start?: string; stepMs?: number; seed?: number } = {},
): FixedEnv {
  const parse = (iso: string): number => {
    const ms = new Date(iso).getTime();
    if (Number.isNaN(ms)) {
      throw fail('INVALID_INPUT', `"${iso}" is not a date.`, 'Use ISO 8601: 2026-11-16T09:00:00Z.');
    }
    return ms;
  };
  let current = parse(options.start ?? '2026-11-16T09:00:00Z');
  const step = options.stepMs ?? 1000;
  const clock: Clock = {
    now() {
      const value = new Date(current);
      current += step;
      return value;
    },
  };
  const random = seededRandom(options.seed ?? 1);
  return {
    clock,
    random,
    ids: createIdGen(clock, random),
    advance(ms) {
      current += ms;
    },
    set(iso) {
      current = parse(iso);
    },
  };
}

/** Timestamps on disk have second precision and are always UTC: `2026-11-17T09:31:55Z`. */
export function isoSeconds(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

/** `2026-11-17`. */
export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
