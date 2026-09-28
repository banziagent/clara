/**
 * Replaying the log. Running every event from the first reproduces the status, assignee,
 * sprint and points of every ticket (C4.5). The board at any past moment, the burndown and
 * the cycle-time numbers all come from here, and `clara doctor` compares the result with the
 * files to find changes that were made behind Clara's back.
 *
 * The reducer reads a small set of conventions in an event's `data`, whatever its kind:
 *
 *   to         the status the ticket moved to
 *   assignee   the new assignee, or null when it was cleared
 *   sprint     the new sprint, or null when it was cleared
 *   points     the new estimate, or null when it was cleared
 *
 * `created` and `renumbered` start a ticket from `status`, `assignee`, `sprint` and
 * `points`. `archived` and `restored` set the archive flag. `sprint_closed` takes the
 * tickets in `returned` out of the sprint, or moves them to the sprint named by `into`.
 * Kinds the reducer does not know are read by the same conventions, so a newer Clara can add
 * kinds without breaking an older reader.
 */
import type { Event, Status } from '../model/types.js';
import { STATUSES } from '../model/types.js';
import { effectiveEvents } from './log.js';

export interface ReplayedTicket {
  id: string;
  status: Status;
  assignee?: string;
  sprint?: string;
  points?: number;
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

function start(event: Event, id: string): ReplayedTicket {
  const data = event.data ?? {};
  const ticket: ReplayedTicket = {
    id,
    status: isStatus(data.status) ? data.status : 'todo',
    archived: false,
    created: event.ts,
    updated: event.ts,
  };
  setText(ticket, 'assignee', data);
  setText(ticket, 'sprint', data);
  setPoints(ticket, data);
  return ticket;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/**
 * The state of every ticket after the given events, which must be oldest first. Events an
 * undo cancelled are left out. Pass a prefix of the log to see the board at a past moment.
 */
export function replay(events: readonly Event[]): Map<string, ReplayedTicket> {
  const tickets = new Map<string, ReplayedTicket>();
  for (const event of effectiveEvents(events)) {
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
      continue;
    }

    const id = event.ticket;
    if (id === undefined) continue;

    if (event.kind === 'created' || event.kind === 'renumbered') {
      tickets.set(id, start(event, id));
      continue;
    }

    const ticket = tickets.get(id);
    if (ticket === undefined) continue;
    if (isStatus(data.to)) ticket.status = data.to;
    setText(ticket, 'assignee', data);
    setText(ticket, 'sprint', data);
    setPoints(ticket, data);
    if (event.kind === 'archived') ticket.archived = true;
    else if (event.kind === 'restored') ticket.archived = false;
    ticket.updated = event.ts;
  }
  return tickets;
}

/** The events up to and including a moment, for `replay` to show the board as it was then. */
export function eventsUntil(events: readonly Event[], at: string): Event[] {
  const limit = Date.parse(at);
  return events.filter((event) => Date.parse(event.ts) <= limit);
}

/** What the files say about one ticket, in the terms replay uses. */
export interface TicketState {
  id: string;
  status: Status;
  assignee?: string;
  sprint?: string;
  archived: boolean;
}

export interface ReplayMismatch {
  ticket: string;
  field: 'status' | 'assignee' | 'sprint' | 'archived' | 'missing_in_log' | 'missing_on_disk';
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
