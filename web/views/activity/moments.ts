/**
 * What the replay scrubber says about the log, apart from the page so it is tested without one:
 * the moments the board changed, which of them a moment falls at, and the board at a moment in
 * its columns.
 */
import { canonicalTimestamp, DATE } from '../../../library/model/values.js';
import type { Event } from '../../client/types.js';
import { plural, STATUSES, type Status } from '../../lib/format.js';

/** A moment the board changed, and what was done at it. */
export interface Stop {
  /** The moment as the log wrote it, which `board.at` reads back exactly. */
  ts: string;
  /** The same, in milliseconds since 1970. */
  time: number;
  /** What was done at this moment, in the order the log wrote it. */
  events: Event[];
}

/** A ticket as it was at a past moment, as `board.at` gives it. */
export interface PastTicket {
  id: string;
  title: string;
  status: Status;
  assignee?: string;
  sprint?: string;
  points?: number;
}

/**
 * The moments the board changed, oldest first, from events the feed gives newest first. Events
 * written at the same moment, as one command's often are, are one stop: the log keeps time to
 * the second, so the board is only ever seen after all of them.
 */
export function stopsOf(events: readonly Event[]): Stop[] {
  const timed = events
    .map((event, place) => ({ event, place, time: Date.parse(event.ts) }))
    .filter((entry) => Number.isFinite(entry.time))
    // Oldest first; at one moment, the order the log wrote them, which is the feed's reversed.
    .sort((a, b) => a.time - b.time || b.place - a.place);
  const stops: Stop[] = [];
  for (const { event, time } of timed) {
    const last = stops.at(-1);
    if (last?.time === time) last.events.push(event);
    else stops.push({ ts: event.ts, time, events: [event] });
  }
  return stops;
}

/**
 * A moment as `board.at` reads one, in milliseconds: a day alone means its last millisecond in
 * UTC, a time needs its zone. Anything else is not a moment, and the server says why.
 */
export function momentOf(text: string): number | undefined {
  if (DATE.test(text)) return Date.parse(`${text}T23:59:59.999Z`);
  return canonicalTimestamp(text) === undefined ? undefined : Date.parse(text);
}

/** The stop a moment shows: the last at or before it, or -1 when it comes before them all. */
export function stopAt(stops: readonly Stop[], time: number): number {
  let low = 0;
  let high = stops.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((stops[middle] as Stop).time <= time) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

export interface Column {
  status: Status;
  tickets: PastTicket[];
}

/**
 * The tickets in the board's columns, each keeping the order it came in. Every column is there,
 * empty or not, so none moves as the moment does.
 */
export function columnsOf(tickets: readonly PastTicket[]): Column[] {
  return STATUSES.map((status) => ({
    status,
    tickets: tickets.filter((ticket) => ticket.status === status),
  }));
}

/** The tickets the events at a stop name. */
export function changedAt(stop: Stop | undefined): Set<string> {
  const ids = new Set<string>();
  for (const event of stop?.events ?? []) if (event.ticket !== undefined) ids.add(event.ticket);
  return ids;
}

/**
 * Where the scrubber stands, in words. `more` says the feed holds only the newest changes, so
 * the first stop is not the first change.
 */
export function position(index: number, count: number, more: boolean): string {
  const of = more ? `the newest ${count}` : String(count);
  if (index < 0)
    return more ? `Before the newest ${plural(count, 'change')}.` : 'Before the first change.';
  return `Change ${index + 1} of ${of}.`;
}
