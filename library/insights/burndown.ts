/**
 * A sprint day by day, read from the log: how much work was in it at the end of each day and
 * how much of that was done. The sprint view draws its burndown (what is left) and burnup
 * (scope and done) from this. Days are UTC dates, as every date Clara writes.
 */
import { replayer } from '../log/replay.js';
import type { Event, Sprint } from '../model/types.js';

export interface SprintDay {
  /** `YYYY-MM-DD`. */
  date: string;
  /** In the sprint at the end of the day: its tickets, and the points of those estimated. */
  tickets: number;
  points: number;
  /** Of those, the ones done. */
  tickets_done: number;
  points_done: number;
}

/** The most days one sprint reports: a sprint left open for years still answers quickly. */
export const MAX_SPRINT_DAYS = 366;

const DAY = 24 * 60 * 60 * 1000;

function dayOf(timestamp: string | undefined): string | undefined {
  return timestamp === undefined ? undefined : timestamp.slice(0, 10);
}

/**
 * The days a sprint has been running: from its start date (or the day it was started, if
 * earlier) to today, or to the day it closed. A planned sprint has none. The last day of a
 * closed sprint is counted just before it closed, before the unfinished work left it.
 */
export function sprintDays(sprint: Sprint, events: readonly Event[], now: Date): SprintDay[] {
  if (sprint.status === 'planned') return [];
  const first = [sprint.start, dayOf(sprint.started)]
    .filter((day): day is string => day !== undefined)
    .sort()[0];
  if (first === undefined) return [];
  const closedAt = sprint.closed === undefined ? undefined : Date.parse(sprint.closed);
  const stop =
    sprint.status === 'closed'
      ? closedAt === undefined
        ? Date.parse(`${sprint.end ?? first}T23:59:59.999Z`)
        : closedAt - 1
      : now.getTime();
  const firstTime = Date.parse(`${first}T00:00:00.000Z`);
  if (!Number.isFinite(firstTime) || !Number.isFinite(stop) || stop < firstTime) return [];
  const count = Math.min(MAX_SPRINT_DAYS, Math.floor((stop - firstTime) / DAY) + 1);
  // A sprint longer than the limit shows its latest days.
  const from = firstTime + (Math.floor((stop - firstTime) / DAY) + 1 - count) * DAY;

  const board = replayer(events);
  const days: SprintDay[] = [];
  for (let index = 0; index < count; index++) {
    const dayStart = from + index * DAY;
    const tickets = board.at(Math.min(dayStart + DAY - 1, stop));
    const day: SprintDay = {
      date: new Date(dayStart).toISOString().slice(0, 10),
      tickets: 0,
      points: 0,
      tickets_done: 0,
      points_done: 0,
    };
    for (const ticket of tickets.values()) {
      if (ticket.sprint !== sprint.id) continue;
      const done = ticket.status === 'done';
      // Archived unfinished work left the sprint; archived finished work still counts as done.
      if (ticket.archived && !done) continue;
      const points = ticket.points ?? 0;
      day.tickets += 1;
      day.points += points;
      if (done) {
        day.tickets_done += 1;
        day.points_done += points;
      }
    }
    days.push(day);
  }
  return days;
}
