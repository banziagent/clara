/**
 * When the work left is likely to be done (D11): a Monte Carlo simulation over how many
 * tickets were done each day of a recent window. Each trial draws a past day at random, again
 * and again, adding up what was done on it until the work left is covered; the days that took
 * give one possible finish. Over many trials, the day by which 50, 80 or 95 percent of them
 * finished is the forecast. The random source is seeded, so the same log, the same seed and
 * the same moment always give the same answer.
 */
import { DAY, dateOf, percentile, startOfDay } from './flow.js';
import { doneAt, type TicketHistory } from './history.js';

/** The longest a trial runs, in days, before it counts as not finishing at all. */
export const MAX_FORECAST_DAYS = 3650;
export const DEFAULT_TRIALS = 10_000;
export const DEFAULT_SEED = 1;
export const DEFAULT_HISTORY_DAYS = 28;

/** A small, fast generator of numbers in [0, 1) from a 32-bit seed (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tickets done on each of the last `days` days up to `now`, today last. */
export function dailyThroughput(
  histories: ReadonlyMap<string, TicketHistory> | Iterable<TicketHistory>,
  days: number,
  now: Date,
): number[] {
  const today = startOfDay(now.getTime());
  const first = today - (days - 1) * DAY;
  const counts = new Array<number>(days).fill(0);
  const all = histories instanceof Map ? histories.values() : histories;
  for (const history of all as Iterable<TicketHistory>) {
    const at = doneAt(history);
    if (at === undefined || at < first || at > now.getTime()) continue;
    const index = Math.floor((startOfDay(at) - first) / DAY);
    counts[index] = (counts[index] as number) + 1;
  }
  return counts;
}

export interface ForecastPoint {
  /** Days from today; 0 is today. Null when fewer than this share of trials ever finished. */
  days: number | null;
  date: string | null;
}

/** The share of trials, to two decimals, that finished by the end of a date. */
export interface ForecastChance {
  date: string;
  chance: number;
}

export type Forecast =
  | {
      remaining: number;
      history_days: number;
      done_in_history: number;
      trials: number;
      seed: number;
      p50: ForecastPoint;
      p80: ForecastPoint;
      p95: ForecastPoint;
      /** Given a date to ask about, such as a sprint's end. */
      by?: ForecastChance;
    }
  | { remaining: number; history_days: number; done_in_history: number; cannot: string };

export interface ForecastOptions {
  /** Tickets done on each past day, as `dailyThroughput` gives them. */
  daily: readonly number[];
  remaining: number;
  now: Date;
  trials?: number;
  seed?: number;
  /** A date, `YYYY-MM-DD`, to give the chance of finishing by the end of. */
  by?: string;
}

export function forecast(options: ForecastOptions): Forecast {
  const { daily, remaining } = options;
  const done = daily.reduce((sum, count) => sum + count, 0);
  const base = { remaining, history_days: daily.length, done_in_history: done };
  if (remaining <= 0) {
    return { ...base, cannot: 'Nothing is left to do, so there is nothing to forecast.' };
  }
  if (done === 0) {
    return {
      ...base,
      cannot: `No ticket was done in the last ${daily.length} ${daily.length === 1 ? 'day' : 'days'}, so there is no pace to forecast from.`,
    };
  }
  const trials = options.trials ?? DEFAULT_TRIALS;
  const seed = options.seed ?? DEFAULT_SEED;
  const random = seededRandom(seed);
  const finishes: number[] = [];
  for (let trial = 0; trial < trials; trial += 1) {
    let left = remaining;
    let day = 0;
    while (left > 0 && day < MAX_FORECAST_DAYS) {
      left -= daily[Math.floor(random() * daily.length)] as number;
      day += 1;
    }
    finishes.push(left > 0 ? Number.POSITIVE_INFINITY : day);
  }
  finishes.sort((a, b) => a - b);
  // Day 1 of a trial is today: work done today counts towards it.
  const today = startOfDay(options.now.getTime());
  const point = (p: number): ForecastPoint => {
    const days = percentile(finishes, p) as number;
    if (!Number.isFinite(days)) return { days: null, date: null };
    return { days: days - 1, date: dateOf(today + (days - 1) * DAY) };
  };
  const result = { ...base, trials, seed, p50: point(50), p80: point(80), p95: point(95) };
  if (options.by === undefined) return result;
  // A trial that took `d` days finished on today + d - 1, so by the end of the date when
  // `d - 1` is at most the days from today to it. A date already past gives no chance.
  const daysTo = Math.round((Date.parse(`${options.by}T00:00:00Z`) - today) / DAY);
  const finished = finishes.filter((days) => days - 1 <= daysTo).length;
  return {
    ...result,
    by: { date: options.by, chance: Math.round((finished / trials) * 100) / 100 },
  };
}
