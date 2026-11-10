/**
 * How work flows through the board over a window of days, read from the log (D11): how much
 * was finished each week, how long tickets took from start to done and from creation to done,
 * how long they waited in review and on questions, how many statuses held each day, and the
 * velocity of each closed sprint. No model and no guess: each number is counted from events.
 * Days are UTC dates, as every date Clara writes.
 */
import { replayer } from '../log/replay.js';
import type { Event, Sprint, Status } from '../model/types.js';
import { STATUSES } from '../model/types.js';
import { doneAt, startedAt, statusOf, type TicketHistory, timeIn } from './history.js';

export const DAY = 24 * 60 * 60 * 1000;

/** The most days one report covers, so a long window still answers quickly. */
export const MAX_FLOW_DAYS = 366;

/** A spread of durations in days, to one decimal: how many, and three percentiles. */
export interface Spread {
  count: number;
  p50: number | null;
  p85: number | null;
  p95: number | null;
}

export interface FlowWeek {
  /** The Monday that starts the week, `YYYY-MM-DD`. */
  week: string;
  done: number;
  points: number;
}

/** The tickets in each status at the end of a day. */
export type FlowDay = { date: string } & Record<Status, number>;

export interface SprintVelocity {
  sprint: string;
  name: string;
  /** Points in the sprint when it started, and points done when it closed. */
  committed: number;
  done: number;
  tickets: number;
  tickets_done: number;
}

export interface FlowReport {
  from: string;
  to: string;
  days: number;
  /** Tickets moved to done in the window that are done still, and their points. */
  done: number;
  points_done: number;
  /** Done a week, on average over the window, to one decimal. */
  per_week: number;
  weeks: FlowWeek[];
  /** From the first move to in progress, blocked or review, to done. */
  cycle_time: Spread;
  /** From creation to done. */
  lead_time: Spread;
  /** Time in review, and time blocked, of the tickets done in the window. */
  review_time: Spread;
  blocked_time: Spread;
  /** Tickets in progress, blocked or in review now. */
  wip: number;
  flow: FlowDay[];
  velocity: SprintVelocity[];
}

/** The value at a percentile of sorted numbers, by nearest rank. */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1] as number;
}

const tenth = (value: number) => Math.round(value * 10) / 10;

export function spread(durations: readonly number[]): Spread {
  const days = durations.map((ms) => ms / DAY).sort((a, b) => a - b);
  const at = (p: number) => {
    const value = percentile(days, p);
    return value === null ? null : tenth(value);
  };
  return { count: days.length, p50: at(50), p85: at(85), p95: at(95) };
}

export const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The Monday on or before a moment, as a date. */
export function weekOf(ms: number): string {
  const day = new Date(ms);
  const back = (day.getUTCDay() + 6) % 7;
  return dateOf(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() - back));
}

/** The start of the UTC day a moment is in. */
export function startOfDay(ms: number): number {
  const day = new Date(ms);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
}

export interface FlowOptions {
  histories: ReadonlyMap<string, TicketHistory>;
  events: readonly Event[];
  sprints: readonly Sprint[];
  /** The window: the last `days` days up to `now`, today included. */
  days: number;
  now: Date;
}

export function flowReport(options: FlowOptions): FlowReport {
  const now = options.now.getTime();
  const days = Math.min(Math.max(1, Math.floor(options.days)), MAX_FLOW_DAYS);
  const first = startOfDay(now) - (days - 1) * DAY;

  const finished = [...options.histories.values()].filter((history) => {
    const at = doneAt(history);
    return at !== undefined && at >= first && at <= now;
  });
  const weeks = new Map<string, FlowWeek>();
  for (let day = first; day <= now; day += DAY) {
    const week = weekOf(day);
    if (!weeks.has(week)) weeks.set(week, { week, done: 0, points: 0 });
  }
  let pointsDone = 0;
  const cycle: number[] = [];
  const lead: number[] = [];
  const review: number[] = [];
  const blocked: number[] = [];
  for (const history of finished) {
    const at = doneAt(history) as number;
    const week = weeks.get(weekOf(at)) as FlowWeek;
    week.done += 1;
    week.points += history.points ?? 0;
    pointsDone += history.points ?? 0;
    const started = startedAt(history);
    if (started !== undefined && started <= at) cycle.push(at - started);
    lead.push(at - history.created);
    review.push(timeIn(history, 'in_review', now));
    blocked.push(timeIn(history, 'blocked', now));
  }

  let wip = 0;
  for (const history of options.histories.values()) {
    if (!history.archived && ['in_progress', 'blocked', 'in_review'].includes(statusOf(history))) {
      wip += 1;
    }
  }

  return {
    from: dateOf(first),
    to: dateOf(now),
    days,
    done: finished.length,
    points_done: pointsDone,
    per_week: tenth((finished.length * 7) / days),
    weeks: [...weeks.values()],
    cycle_time: spread(cycle),
    lead_time: spread(lead),
    review_time: spread(review),
    blocked_time: spread(blocked),
    wip,
    flow: cumulativeFlow(options.events, first, now),
    velocity: velocity(options.sprints),
  };
}

/**
 * The tickets in each status at the end of each day. An archived ticket leaves the count, but
 * one archived once done stays in done, so done never falls because old work was put away.
 */
export function cumulativeFlow(events: readonly Event[], first: number, now: number): FlowDay[] {
  const replay = replayer(events);
  const flow: FlowDay[] = [];
  for (let day = first; day <= now; day += DAY) {
    const end = Math.min(day + DAY - 1, now);
    const counts = Object.fromEntries(STATUSES.map((status) => [status, 0])) as Record<
      Status,
      number
    >;
    for (const ticket of replay.at(end).values()) {
      if (ticket.archived && ticket.status !== 'done') continue;
      counts[ticket.status] += 1;
    }
    flow.push({ date: dateOf(day), ...counts });
  }
  return flow;
}

/**
 * What each closed sprint committed to when it started and finished by the time it closed, in
 * points and tickets, in the order they closed. Both are written on the sprint itself.
 */
export function velocity(sprints: readonly Sprint[]): SprintVelocity[] {
  return sprints
    .filter((sprint) => sprint.status === 'closed')
    .sort((a, b) => (a.closed ?? '').localeCompare(b.closed ?? ''))
    .map((sprint) => ({
      sprint: sprint.id,
      name: sprint.name,
      committed: sprint.commitment?.points ?? 0,
      done: sprint.result?.points ?? 0,
      tickets: sprint.commitment?.tickets.length ?? 0,
      tickets_done: sprint.result?.done.length ?? 0,
    }));
}
