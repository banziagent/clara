/**
 * Replaying the log. Running every event from the first reproduces the status, assignee,
 * sprint and points of every ticket (C4.5), and its title as far as the log records it. The board at any past moment, the burndown and
 * the cycle-time numbers all come from here, and `clara doctor` compares the result with the
 * files to find changes that were made behind Clara's back.
 *
 * The reducer reads a small set of conventions in an event's `data`, whatever its kind:
 *
 *   to         the status the ticket moved to
 *   assignee   the new assignee, or null when it was cleared
 *   sprint     the new sprint, or null when it was cleared
 *   points     the new estimate, or null when it was cleared
 *   title      the new title (`created` names it, and `updated` when it changed)
 *
 * `created` and `renumbered` start a ticket from `status`, `assignee`, `sprint` and
 * `points`. A `renumbered` event names the `created` event it replaces in `event`, and that
 * creation is then skipped: it is how `clara doctor` settles a number two branches both
 * used. `archived` and `restored` set the archive flag. `repaired` records what the files
 * said when doctor found them out of step with the log: it starts the ticket when the log
 * never created it, sets `archived` when given, and drops the ticket when `removed` is true.
 * `sprint_closed` takes the tickets in `returned` out of the sprint, or moves them to the
 * sprint named by `into`.
 * Kinds the reducer does not know are read by the same conventions, so a newer Clara can add
 * kinds without breaking an older reader.
 */
import { ticketNumber } from '../model/ids.js';
import type { Event, Status } from '../model/types.js';
import { STATUSES } from '../model/types.js';
import { DATE, isTimestamp } from '../model/values.js';
import { effectiveEvents } from './effective.js';

/** The `created` events a `renumbered` event replaced. */
function replacedCreations(events: readonly Event[]): Set<string> {
  const replaced = new Set<string>();
  for (const event of events) {
    const from = event.data?.event;
    if (event.kind === 'renumbered' && typeof from === 'string') replaced.add(from);
  }
  return replaced;
}

export interface ReplayedTicket {
  id: string;
  status: Status;
  assignee?: string;
  sprint?: string;
  points?: number;
  /**
   * The title as the log last named it. A title edited by hand in the file is not in the
   * log, so the board at a past moment shows the one the log knew.
   */
  title?: string;
  archived: boolean;
  /** When the ticket was created, and when its latest event happened. */
  created: string;
  updated: string;
}

function isStatus(value: unknown): value is Status {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value);
}

function setText<K extends 'assignee' | 'sprint'>(
  ticket: ReplayedTicket,
  key: K,
  data: Record<string, unknown>,
): void {
  if (!(key in data)) return;
  const value = data[key];
  if (typeof value === 'string' && value !== '') ticket[key] = value;
  else delete ticket[key];
}

function setPoints(ticket: ReplayedTicket, data: Record<string, unknown>): void {
  if (!('points' in data)) return;
  const value = data.points;
  if (typeof value === 'number' && Number.isFinite(value)) ticket.points = value;
  else delete ticket.points;
}

function setTitle(ticket: ReplayedTicket, data: Record<string, unknown>): void {
  if (typeof data.title === 'string' && data.title !== '') ticket.title = data.title;
}

function start(event: Event, id: string): ReplayedTicket {
  const data = event.data ?? {};
  const ticket: ReplayedTicket = {
    id,
    status: isStatus(data.status) ? data.status : 'todo',
    archived: data.archived === true,
    created: event.ts,
    updated: event.ts,
  };
  setText(ticket, 'assignee', data);
  setText(ticket, 'sprint', data);
  setPoints(ticket, data);
  setTitle(ticket, data);
  return ticket;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/** Applies one event to the tickets, by the conventions at the top of this file. */
function apply(tickets: Map<string, ReplayedTicket>, event: Event, replaced: ReadonlySet<string>) {
  const data = event.data ?? {};

  if (event.kind === 'sprint_closed') {
    const into = typeof data.into === 'string' && data.into !== '' ? data.into : undefined;
    for (const id of strings(data.returned)) {
      const ticket = tickets.get(id);
      if (ticket === undefined || ticket.sprint !== data.sprint) continue;
      if (into === undefined) delete ticket.sprint;
      else ticket.sprint = into;
      ticket.updated = event.ts;
    }
    return;
  }

  const id = event.ticket;
  if (id === undefined) return;

  if (event.kind === 'created' || event.kind === 'renumbered') {
    if (!replaced.has(event.id)) tickets.set(id, start(event, id));
    return;
  }

  if (event.kind === 'repaired') {
    if (data.removed === true) {
      tickets.delete(id);
      return;
    }
    if (!tickets.has(id)) tickets.set(id, start(event, id));
    if (typeof data.archived === 'boolean')
      (tickets.get(id) as ReplayedTicket).archived = data.archived;
  }

  const ticket = tickets.get(id);
  if (ticket === undefined) return;
  if (isStatus(data.to)) ticket.status = data.to;
  setText(ticket, 'assignee', data);
  setText(ticket, 'sprint', data);
  setPoints(ticket, data);
  setTitle(ticket, data);
  if (event.kind === 'archived') ticket.archived = true;
  else if (event.kind === 'restored') ticket.archived = false;
  ticket.updated = event.ts;
}

/**
 * The state of every ticket after the given events, which must be oldest first. Events an
 * undo cancelled are left out. Pass a prefix of the log to see the board at a past moment.
 */
export function replay(events: readonly Event[]): Map<string, ReplayedTicket> {
  const tickets = new Map<string, ReplayedTicket>();
  const effective = effectiveEvents(events);
  const replaced = replacedCreations(effective);
  for (const event of effective) apply(tickets, event, replaced);
  return tickets;
}

/** Walks the board forward through time, for a series of moments such as the end of each day. */
export interface Replayer {
  /**
   * The state of every ticket at a moment, in milliseconds since 1970, after every event at or
   * before it. Moments must be asked for in order; the map is the same one each time, updated.
   */
  at(moment: number): ReadonlyMap<string, ReplayedTicket>;
}

/**
 * A replay that can stop along the way: one pass over the log, however many moments are
 * asked for. Events are taken in time order. An undo cancels its event at every moment, as
 * the timeline shows it: what was undone is treated as never having happened.
 */
export function replayer(events: readonly Event[]): Replayer {
  const tickets = new Map<string, ReplayedTicket>();
  const effective = inTimeOrder(events);
  const replaced = replacedCreations(effective.map((entry) => entry.event));
  let next = 0;
  return {
    at(moment) {
      while (next < effective.length && (effective[next]?.time as number) <= moment) {
        apply(tickets, (effective[next] as (typeof effective)[number]).event, replaced);
        next += 1;
      }
      return tickets;
    },
  };
}

/**
 * Replays the log one event at a time, in time order, and calls `visit` after each with the
 * event, its time in milliseconds, the status its ticket had just before it (none for an event
 * that starts the ticket or names none) and every ticket as it is after it. How long each
 * ticket spent in each status is read from here. A creation a renumber replaced changed
 * nothing, so it is not visited: it names the number the other ticket kept.
 */
export function replayEach(
  events: readonly Event[],
  visit: (
    event: Event,
    time: number,
    before: Status | undefined,
    tickets: ReadonlyMap<string, ReplayedTicket>,
  ) => void,
): void {
  const tickets = new Map<string, ReplayedTicket>();
  const effective = inTimeOrder(events);
  const replaced = replacedCreations(effective.map((entry) => entry.event));
  for (const { event, time } of effective) {
    const before = event.ticket === undefined ? undefined : tickets.get(event.ticket)?.status;
    apply(tickets, event, replaced);
    if (!replaced.has(event.id)) visit(event, time, before, tickets);
  }
}

/** The events an undo left standing, oldest first; events at the same moment keep their order. */
function inTimeOrder(events: readonly Event[]): { event: Event; time: number }[] {
  return effectiveEvents(events)
    .map((event, index) => ({ event, index, time: Date.parse(event.ts) }))
    .sort((a, b) => a.time - b.time || a.index - b.index);
}

/** The events up to and including a moment, for `replay` to show the board as it was then. */
export function eventsUntil(events: readonly Event[], at: string): Event[] {
  const limit = Date.parse(at);
  return events.filter((event) => Date.parse(event.ts) <= limit);
}

/** The last millisecond of a day. */
const DAY_END = 24 * 60 * 60 * 1000 - 1;

/** A moment as a caller writes it: a day, meaning its end in UTC, or a time with a zone. */
export function momentOf(text: string): number | undefined {
  if (DATE.test(text)) {
    const start = Date.parse(`${text}T00:00:00Z`);
    return Number.isNaN(start) ? undefined : start + DAY_END;
  }
  return isTimestamp(text) ? Date.parse(text) : undefined;
}

/** One ticket on the board at a past moment, as `board.at` answers. */
export interface TicketThen {
  id: string;
  title: string;
  status: Status;
  assignee?: string;
  sprint?: string;
  points?: number;
}

/** The board at a past moment, and the range of the log there is to look back over. */
export interface BoardThen {
  at: string;
  first: string | null;
  last: string | null;
  tickets: TicketThen[];
}

/**
 * The board as it stood at a moment: every ticket that existed then and was not archived,
 * in number order. `titleOf` names a ticket the log never titled, which only `doctor`
 * recorded. `early` is set when the moment comes before anything happened. The static board
 * runs this in the page (D-132); `board.at` runs it here.
 */
export function boardThen(
  events: readonly Event[],
  moment: number,
  titleOf: (id: string) => string | undefined,
): { board: BoardThen; early: boolean } {
  // The log's first and last moments, as it wrote them: the range there is to look over.
  let first: string | null = null;
  let last: string | null = null;
  for (const { ts } of events) {
    const time = Date.parse(ts);
    if (!Number.isFinite(time)) continue;
    if (first === null || time < Date.parse(first)) first = ts;
    if (last === null || time > Date.parse(last)) last = ts;
  }
  const at = new Date(moment).toISOString();
  // The log as it stood then: an undo written later had not happened yet, so what it took
  // back is on the board at this moment, as it was.
  const replayed = replayer(eventsUntil(events, at)).at(moment);
  const tickets = [...replayed.values()]
    .filter((ticket) => !ticket.archived)
    .sort((a, b) => ticketNumber(a.id) - ticketNumber(b.id))
    .map((ticket) => ({
      id: ticket.id,
      title: ticket.title ?? titleOf(ticket.id) ?? ticket.id,
      status: ticket.status,
      ...(ticket.assignee !== undefined && { assignee: ticket.assignee }),
      ...(ticket.sprint !== undefined && { sprint: ticket.sprint }),
      ...(ticket.points !== undefined && { points: ticket.points }),
    }));
  const early = first !== null && moment < Date.parse(first);
  return { board: { at, first, last, tickets }, early };
}

/** What `board.at` warns when the moment comes before the log starts. */
export function earlyWarning(first: string): string {
  const day = new Date(Date.parse(first)).toISOString().slice(0, 10);
  return `The log starts on ${day}; nothing had happened yet.`;
}

/** What the files say about one ticket, in the terms replay uses. */
export interface TicketState {
  id: string;
  status: Status;
  assignee?: string;
  sprint?: string;
  points?: number;
  archived: boolean;
}

export interface ReplayMismatch {
  ticket: string;
  field:
    | 'status'
    | 'assignee'
    | 'sprint'
    | 'points'
    | 'archived'
    | 'missing_in_log'
    | 'missing_on_disk';
  /** What the file says, and what the log says. */
  file?: string;
  log?: string;
}

/**
 * Where the files and the log disagree. An empty list is the normal case. A mismatch means
 * a file was edited by hand or a merge went wrong; `clara doctor --fix` records the files'
 * version in the log so the two agree again.
 */
export function compareWithReplay(
  current: Iterable<TicketState>,
  replayed: ReadonlyMap<string, ReplayedTicket>,
): ReplayMismatch[] {
  const mismatches: ReplayMismatch[] = [];
  const seen = new Set<string>();
  for (const ticket of current) {
    seen.add(ticket.id);
    const logged = replayed.get(ticket.id);
    if (logged === undefined) {
      mismatches.push({ ticket: ticket.id, field: 'missing_in_log' });
      continue;
    }
    if (logged.status !== ticket.status) {
      mismatches.push({
        ticket: ticket.id,
        field: 'status',
        file: ticket.status,
        log: logged.status,
      });
    }
    for (const field of ['assignee', 'sprint'] as const) {
      if (logged[field] !== ticket[field]) {
        const mismatch: ReplayMismatch = { ticket: ticket.id, field };
        if (ticket[field] !== undefined) mismatch.file = ticket[field];
        if (logged[field] !== undefined) mismatch.log = logged[field];
        mismatches.push(mismatch);
      }
    }
    // Burndown and velocity add up the logged estimates, so a hand-edited one counts too.
    if (logged.points !== ticket.points) {
      const mismatch: ReplayMismatch = { ticket: ticket.id, field: 'points' };
      if (ticket.points !== undefined) mismatch.file = String(ticket.points);
      if (logged.points !== undefined) mismatch.log = String(logged.points);
      mismatches.push(mismatch);
    }
    if (logged.archived !== ticket.archived) {
      mismatches.push({
        ticket: ticket.id,
        field: 'archived',
        file: String(ticket.archived),
        log: String(logged.archived),
      });
    }
  }
  for (const id of replayed.keys()) {
    if (!seen.has(id)) mismatches.push({ ticket: id, field: 'missing_on_disk' });
  }
  return mismatches.sort((a, b) => (a.ticket < b.ticket ? -1 : a.ticket > b.ticket ? 1 : 0));
}
