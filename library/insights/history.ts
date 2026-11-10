/**
 * Each ticket's life as a series of statuses, read from the log: when it was created, and each
 * stretch of time it spent in one status. Flow metrics, the forecast and the scorecards are
 * arithmetic over these (D11). Times are milliseconds since 1970; a stretch still going has no
 * end. A ticket a repair removed has no history.
 */
import { replayEach } from '../log/replay.js';
import type { Event, Status } from '../model/types.js';

export interface Stretch {
  status: Status;
  from: number;
  /** When the ticket left this status; absent while it is still in it. */
  to?: number;
}

export interface TicketHistory {
  id: string;
  created: number;
  /** Oldest first, each a different status from the one before. */
  stretches: Stretch[];
  /** As the log leaves it. */
  archived: boolean;
  points?: number;
}

/** The statuses in which a ticket is being worked on, as opposed to waiting to be or done. */
export const ACTIVE: ReadonlySet<Status> = new Set(['in_progress', 'blocked', 'in_review']);

export function ticketHistories(events: readonly Event[]): Map<string, TicketHistory> {
  const histories = new Map<string, TicketHistory>();
  replayEach(events, (event, time, _before, tickets) => {
    if (event.ticket === undefined) return;
    const ticket = tickets.get(event.ticket);
    if (ticket === undefined) {
      histories.delete(event.ticket);
      return;
    }
    let history = histories.get(ticket.id);
    if (history === undefined || event.kind === 'created' || event.kind === 'renumbered') {
      history = {
        id: ticket.id,
        created: time,
        stretches: [{ status: ticket.status, from: time }],
        archived: false,
      };
      histories.set(ticket.id, history);
    }
    const last = history.stretches[history.stretches.length - 1] as Stretch;
    if (last.status !== ticket.status) {
      last.to = time;
      history.stretches.push({ status: ticket.status, from: time });
    }
    history.archived = ticket.archived;
    if (ticket.points === undefined) delete history.points;
    else history.points = ticket.points;
  });
  return histories;
}

/** The status a ticket is in now. */
export function statusOf(history: TicketHistory): Status {
  return (history.stretches[history.stretches.length - 1] as Stretch).status;
}

/** When a ticket that is done now was last moved to done. */
export function doneAt(history: TicketHistory): number | undefined {
  const last = history.stretches[history.stretches.length - 1] as Stretch;
  return last.status === 'done' ? last.from : undefined;
}

/** When work on a ticket first started: its first move to in progress, blocked or review. */
export function startedAt(history: TicketHistory): number | undefined {
  return history.stretches.find((stretch) => ACTIVE.has(stretch.status))?.from;
}

/** How long a ticket spent in a status, up to `until` for a stretch still going. */
export function timeIn(history: TicketHistory, status: Status, until: number): number {
  let total = 0;
  for (const stretch of history.stretches) {
    if (stretch.status !== status) continue;
    total += Math.max(0, (stretch.to ?? until) - stretch.from);
  }
  return total;
}

/** The status a ticket was in at a moment; none before it was created. */
export function statusAt(history: TicketHistory, moment: number): Status | undefined {
  let status: Status | undefined;
  for (const stretch of history.stretches) {
    if (stretch.from > moment) break;
    status = stretch.status;
  }
  return status;
}
