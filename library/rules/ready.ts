/**
 * Rule 7. Ready work is what `clara next` hands out: in todo, every dependency done, and
 * free or already assigned to whoever asks. It comes in the order the team set: the active
 * sprint first, then priority, then rank.
 */
import type { TicketLookup } from '../model/board.js';
import type { Ticket } from '../model/types.js';
import { PRIORITIES } from '../model/types.js';
import { unmetDependencies } from './deps.js';
import { compareRank } from './rank.js';

/** True when the ticket can be started now by `asker`, or by anyone when no asker is given. */
export function isReady(ticket: Ticket, lookup: TicketLookup, asker?: string): boolean {
  if (ticket.status !== 'todo' || ticket.type === 'epic') return false;
  if (ticket.assignee !== undefined && ticket.assignee !== asker) return false;
  return unmetDependencies(ticket, lookup).length === 0;
}

/** The order of ready work: the active sprint, then priority, then rank. */
export function compareReady(a: Ticket, b: Ticket, activeSprint?: string): number {
  if (activeSprint !== undefined) {
    const inA = a.sprint === activeSprint ? 0 : 1;
    const inB = b.sprint === activeSprint ? 0 : 1;
    if (inA !== inB) return inA - inB;
  }
  const priority = PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority);
  return priority !== 0 ? priority : compareRank(a, b);
}

export interface ReadyOptions {
  asker?: string;
  activeSprint?: string;
}

/** Every ready ticket, best first. */
export function readyTickets(
  tickets: Iterable<Ticket>,
  lookup: TicketLookup,
  options: ReadyOptions = {},
): Ticket[] {
  const ready: Ticket[] = [];
  for (const ticket of tickets) if (isReady(ticket, lookup, options.asker)) ready.push(ticket);
  return ready.sort((a, b) => compareReady(a, b, options.activeSprint));
}
