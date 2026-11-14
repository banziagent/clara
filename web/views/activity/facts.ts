/**
 * What the activity feed says about the log, apart from the page so it is tested without one:
 * the events in days, in the reader's own zone, and everyone the feed can be narrowed to.
 */
import type { Event } from '../../client/types.js';
import { isAgent, shortDate } from '../../lib/format.js';

/** How many events the feed reads at first, and how many more each "Show older" adds. */
export const PAGE = 100;
/** The most `activity.list` returns at once; past it, a filter reaches further back. */
export const MOST = 1000;

const pad = (value: number) => String(value).padStart(2, '0');

function dayOf(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The day a moment falls on where the reader is, as `YYYY-MM-DD`; the text itself when it is not a time. */
export function localDay(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dayOf(date);
}

/** The time of day where the reader is: "14:05". */
export function clockTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The day before a `YYYY-MM-DD` day, on the calendar, so a change of clocks never skips one. */
export function dayBefore(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return dayOf(new Date(year ?? 0, (month ?? 1) - 1, (date ?? 1) - 1));
}

/** "Today", "Yesterday", or the date. */
export function dayHeading(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === dayBefore(today)) return 'Yesterday';
  return shortDate(day);
}

export interface DayGroup {
  day: string;
  heading: string;
  events: Event[];
}

/** The events, newest first as the log gives them, under the day each happened. */
export function byDay(events: readonly Event[], today: string): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const event of events) {
    const day = localDay(event.ts);
    let group = groups.at(-1);
    if (group?.day !== day) {
      group = { day, heading: dayHeading(day, today), events: [] };
      groups.push(group);
    }
    group.events.push(event);
  }
  return groups;
}

/** The newest moment among events, as written, whatever order they came in; none for none. */
export function newest(events: readonly Event[]): string | undefined {
  let found: { ts: string; time: number } | undefined;
  for (const { ts } of events) {
    const time = Date.parse(ts);
    if (Number.isFinite(time) && (found === undefined || time > found.time)) found = { ts, time };
  }
  return found?.ts;
}

/**
 * Everyone the feed can be narrowed to: the board's people, then its agents, then anyone else
 * the events name (a person since removed, an agent with no profile, `system`), each once.
 */
export function actorsOf(
  people: readonly string[],
  agents: readonly string[],
  events: readonly Event[],
): string[] {
  const known = [
    ...[...people].sort((a, b) => a.localeCompare(b)),
    ...agents.map((name) => `agent:${name}`).sort(),
  ];
  const seen = new Set(known);
  const others = new Set<string>();
  for (const event of events) if (!seen.has(event.actor)) others.add(event.actor);
  const rest = [...others].sort((a, b) => {
    // Other people, then other agents, then `system`.
    const rank = (actor: string) => (actor === 'system' ? 2 : isAgent(actor) ? 1 : 0);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  return [...known, ...rest];
}
