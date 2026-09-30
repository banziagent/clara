/**
 * `activity/YYYY-MM.jsonl`: one event per line, appended and never edited. Git merges the
 * file by union, so after a merge lines can be out of order or repeated; reading sorts them
 * by id and drops repeats.
 */
import { ULID } from '../env.js';
import type { Event } from '../model/types.js';
import { normalizeText } from './frontmatter.js';

/** The file an event belongs in, from its timestamp: `activity/2026-11.jsonl`. */
export function logPathFor(ts: string): string {
  return `activity/${ts.slice(0, 7)}.jsonl`;
}

export function isLogPath(path: string): boolean {
  return /^activity\/\d{4}-\d{2}\.jsonl$/.test(path);
}

/** One line, without the newline. Keys are always in the order `v, id, ts, actor, kind, ticket, data`. */
export function serializeEvent(event: Event): string {
  const out: Record<string, unknown> = {
    v: event.v,
    id: event.id,
    ts: event.ts,
    actor: event.actor,
    kind: event.kind,
  };
  if (event.ticket !== undefined) out.ticket = event.ticket;
  if (event.data !== undefined && Object.keys(event.data).length > 0) out.data = event.data;
  return JSON.stringify(out);
}

export interface LogProblem {
  /** 1-based line number in the file. */
  line: number;
  message: string;
}

export interface ParsedLog {
  events: Event[];
  problems: LogProblem[];
}

function readLine(line: string): Event | string {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return 'is not valid JSON';
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'is not a JSON object';
  }
  const raw = value as Record<string, unknown>;
  if (raw.v !== 1) return 'has a version this Clara does not read';
  if (typeof raw.id !== 'string' || raw.id === '') return 'has no id';
  // Replay orders events by id, so an id that is not a ULID would sort wherever its text
  // falls, and a line such as `"id":"zz"` would have the last word forever. ULIDs are
  // case-insensitive; Clara writes them in upper case and reads either.
  const id = raw.id.toUpperCase();
  if (!ULID.test(id)) return 'has an id that is not a ULID';
  if (typeof raw.ts !== 'string' || Number.isNaN(Date.parse(raw.ts))) return 'has no valid time';
  if (typeof raw.actor !== 'string' || raw.actor === '') return 'has no actor';
  if (typeof raw.kind !== 'string' || raw.kind === '') return 'has no kind';
  const event: Event = { v: 1, id, ts: raw.ts, actor: raw.actor, kind: raw.kind };
  if (typeof raw.ticket === 'string') event.ticket = raw.ticket;
  if (typeof raw.data === 'object' && raw.data !== null && !Array.isArray(raw.data)) {
    event.data = raw.data as Record<string, unknown>;
  }
  return event;
}

/**
 * Reads one log file. A line that cannot be read is reported and skipped: one bad line never
 * hides the rest of the history.
 */
export function parseLog(text: string): ParsedLog {
  const events: Event[] = [];
  const problems: LogProblem[] = [];
  const lines = normalizeText(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (line.trim() === '') continue;
    const result = readLine(line);
    if (typeof result === 'string')
      problems.push({ line: i + 1, message: `Line ${i + 1} ${result}.` });
    else events.push(result);
  }
  return { events, problems };
}

/** Oldest first, each id once. Ids are ULIDs, so sorting by id is sorting by time. */
export function sortEvents(events: readonly Event[]): Event[] {
  const sorted = [...events].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return sorted.filter((event, index) => index === 0 || event.id !== sorted[index - 1]?.id);
}
