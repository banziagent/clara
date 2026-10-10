/**
 * The activity log: every state change, once, in order (C4.5). Events are appended and never
 * edited. An undo appends an `undone` event that names the events it cancels (D-010), so
 * anything that computes state or numbers reads the log through `effectiveEvents`.
 */
import type { Env } from '../env.js';
import { isoSeconds } from '../env.js';
import { isLogPath, parseLog, sortEvents } from '../format/events.js';
import { ACTIVITY_DIR } from '../format/paths.js';
import { splitTicketId } from '../model/ids.js';
import type { Event, EventKind, FileProblem } from '../model/types.js';
import type { Storage } from '../storage/types.js';

/**
 * Builds one event. `ts` defaults to the clock; an operation passes its own so all its events
 * agree. `after` is the newest event the caller has read: the new one sorts after it.
 */
export function makeEvent(
  env: Env,
  actor: string,
  kind: EventKind,
  options: { ticket?: string; data?: Record<string, unknown>; ts?: string; after?: string } = {},
): Event {
  // The time is read before the id is made, so the id never sorts before its own timestamp.
  const ts = options.ts ?? isoSeconds(env.clock.now());
  const event: Event = { v: 1, id: env.ids.event(options.after), ts, actor, kind };
  if (options.ticket !== undefined) event.ticket = options.ticket;
  if (options.data !== undefined && Object.keys(options.data).length > 0) {
    event.data = options.data;
  }
  return event;
}

/** The ids an `undone` event cancels. */
export function cancelledBy(event: Event): string[] {
  const ids = event.kind === 'undone' ? event.data?.events : undefined;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

/** Every id that some `undone` event in the list cancels. */
export function cancelledIds(events: readonly Event[]): Set<string> {
  const cancelled = new Set<string>();
  for (const event of events) for (const id of cancelledBy(event)) cancelled.add(id);
  return cancelled;
}

/**
 * The events that still count: everything except what an undo cancelled. The `undone`
 * events themselves stay, because they are part of the history, and change no state.
 */
export function effectiveEvents(events: readonly Event[]): Event[] {
  const cancelled = cancelledIds(events);
  return cancelled.size === 0 ? [...events] : events.filter((event) => !cancelled.has(event.id));
}

/**
 * The ticket each `created` event belongs to after `clara doctor` renumbered it: a
 * `renumbered` event names the creation it replaces in `data.event`, and its own `ticket` is
 * the new number. A ticket renumbered again is followed to its last number, and so is the
 * `renumbered` event that a later one replaced.
 */
export function movedCreations(events: readonly Event[]): Map<string, string> {
  const replacedBy = new Map<string, Event>();
  for (const event of events) {
    const from = event.data?.event;
    if (event.kind === 'renumbered' && typeof from === 'string' && event.ticket !== undefined) {
      replacedBy.set(from, event);
    }
  }
  const owners = new Map<string, string>();
  for (const [id, first] of replacedBy) {
    let last = first;
    // Hand-edited data could make a loop; each event is followed once.
    const seen = new Set<string>();
    while (!seen.has(last.id)) {
      seen.add(last.id);
      const next = replacedBy.get(last.id);
      if (next === undefined) break;
      last = next;
    }
    owners.set(id, last.ticket as string);
  }
  return owners;
}

/**
 * True when the event belongs on a ticket's timeline. Events that touch many tickets at
 * once (an undo, a sprint closing) name them in their data instead of the `ticket` field. A
 * creation `clara doctor` renumbered belongs to the ticket it became (`moved`, from
 * `movedCreations`), not to the number it was made with.
 */
export function concerns(
  event: Event,
  ticket: string,
  moved: ReadonlyMap<string, string> = new Map(),
): boolean {
  const owner = moved.get(event.id);
  if (owner !== undefined) return owner === ticket;
  if (event.ticket === ticket) return true;
  const data = event.data;
  if (data === undefined) return false;
  for (const key of ['tickets', 'done', 'returned'] as const) {
    const list = data[key];
    if (Array.isArray(list) && list.includes(ticket)) return true;
  }
  return false;
}

export interface LoadedLog {
  /** Oldest first, each id once. */
  events: Event[];
  problems: FileProblem[];
}

/** What is remembered about one log file between reads. */
export interface LogFileEntry {
  tag: string;
  events: Event[];
  problems: FileProblem[];
}

export type LogCache = Map<string, LogFileEntry>;

function readLogFile(path: string, content: string, tag: string): LogFileEntry {
  const parsed = parseLog(content);
  return {
    tag,
    events: parsed.events,
    problems: parsed.problems.map((problem) => ({
      path,
      message: problem.message,
      hint: 'Fix or delete that line. Every line of the log is one JSON object.',
    })),
  };
}

/**
 * Reads the whole log. Files are read side by side; a file whose tag has not changed since
 * the last read comes from the cache, so only the current month is usually read again.
 */
export async function loadLog(storage: Storage, cache?: LogCache): Promise<LoadedLog> {
  const entries = (await storage.list(ACTIVITY_DIR)).filter((entry) => isLogPath(entry.path));
  const files = await Promise.all(
    entries.map(async (entry) => {
      const known = cache?.get(entry.path);
      if (known && known.tag === entry.tag) return known;
      const file = await storage.read(entry.path);
      // Deleted between the listing and the read: the next load will see that.
      if (file === null) return undefined;
      const loaded = readLogFile(entry.path, file.content, file.tag);
      cache?.set(entry.path, loaded);
      return loaded;
    }),
  );
  if (cache) {
    const live = new Set(entries.map((entry) => entry.path));
    for (const path of cache.keys()) if (!live.has(path)) cache.delete(path);
  }
  const events: Event[] = [];
  const problems: FileProblem[] = [];
  for (const file of files) {
    if (file === undefined) continue;
    for (const event of file.events) events.push(event);
    for (const problem of file.problems) problems.push(problem);
  }
  return { events: sortEvents(events), problems };
}

/**
 * The newest event id in the latest log files: the month this transaction writes to and the
 * newest month on the board, which differ when a teammate's clock runs ahead. A new event
 * must sort after it, or replay would put it before something that happened earlier (C4.5).
 * Only these files are read, and a file whose tag has not changed comes from the cache.
 */
export async function newestLoggedId(
  storage: Storage,
  writingTo: string,
  cache?: LogCache,
): Promise<string | undefined> {
  const entries = (await storage.list(ACTIVITY_DIR)).filter((entry) => isLogPath(entry.path));
  const latest = entries.at(-1);
  const wanted = entries.filter((entry) => entry === latest || entry.path === writingTo);
  let newest: string | undefined;
  for (const entry of wanted) {
    let known = cache?.get(entry.path);
    if (known === undefined || known.tag !== entry.tag) {
      const file = await storage.read(entry.path);
      if (file === null) continue;
      known = readLogFile(entry.path, file.content, file.tag);
      cache?.set(entry.path, known);
    }
    for (const event of known.events)
      if (newest === undefined || event.id > newest) newest = event.id;
  }
  return newest;
}

export interface Allocated {
  /** The highest ticket number a `created` or `renumbered` event ever used for this key. */
  ticket: number;
  /** The highest sprint number a `sprint_created` event ever used. */
  sprint: number;
}

/**
 * The highest ticket and sprint numbers the log has ever seen (D-011). Numbers are never
 * reused, even after an undone create or a deleted file, so this looks at every event, the
 * cancelled ones included. A ticket gets its number from `created`, or from `renumbered`
 * when doctor moves it off a number two branches both used.
 */
export function highestAllocated(events: readonly Event[], key: string): Allocated {
  let ticket = 0;
  let sprint = 0;
  for (const event of events) {
    if ((event.kind === 'created' || event.kind === 'renumbered') && event.ticket !== undefined) {
      const parts = splitTicketId(event.ticket);
      if (parts && parts.key === key && parts.number > ticket) ticket = parts.number;
    } else if (event.kind === 'sprint_created') {
      const match = /^S([1-9][0-9]{0,5})$/.exec(String(event.data?.sprint ?? ''));
      if (match && Number(match[1]) > sprint) sprint = Number(match[1]);
    }
  }
  return { ticket, sprint };
}
