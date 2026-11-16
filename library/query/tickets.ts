/**
 * The tickets a query matches, from tickets already read. `ticket.list` runs it on the board
 * it read; the static board runs the same code in the page on its snapshot (D-132), so a
 * filter there finds what `clara list` finds.
 */
import type { TicketLookup } from '../model/board.js';
import { activeSprintOf } from '../model/board.js';
import type { Config, Sprint, Ticket } from '../model/types.js';
import { isStale } from '../rules/claims.js';
import { unmetDependencies } from '../rules/deps.js';
import { isReady } from '../rules/ready.js';
import { mustParseQuery } from './parser.js';
import { runQuery } from './run.js';

/** Everything a query is run against. */
export interface TicketPool {
  live: Iterable<Ticket>;
  archived: Iterable<Ticket>;
  sprints: Iterable<Sprint>;
  config: Pick<Config, 'key' | 'stale_after_minutes'>;
  /** Finds any ticket, live or archived, for dependencies. */
  lookup: TicketLookup;
  now: Date;
  /** Who is asking; without one, `is:mine` matches nothing. */
  me?: string | undefined;
}

/**
 * The tickets a query matches (docs/QUERY.md), live ones and, with `archived`, archived ones
 * too, in the order the query asks for. `is:mine` means `pool.me`. A query that does not
 * parse throws INVALID_QUERY.
 */
export function findTickets(text: string, pool: TicketPool, archived = false): Ticket[] {
  const query = mustParseQuery(text);
  const tickets = [...pool.live];
  if (archived) tickets.push(...pool.archived);
  return runQuery(query, tickets, {
    now: pool.now,
    ...(pool.me !== undefined && { me: pool.me }),
    activeSprint: activeSprintOf(pool.sprints)?.id,
    key: pool.config.key,
    isReady: (ticket) => isReady(ticket, pool.lookup, pool.me),
    isStale: (ticket) => isStale(ticket, pool.config, pool.now),
  });
}

/** What `ticket.list` answers: the tickets, and what each one still waits for. */
export function listTickets(
  text: string,
  pool: TicketPool,
  archived = false,
): { tickets: Ticket[]; count: number; waiting: Record<string, string[]> } {
  const tickets = findTickets(text, pool, archived);
  const waiting: Record<string, string[]> = {};
  for (const ticket of tickets) {
    const unmet = unmetDependencies(ticket, pool.lookup);
    if (unmet.length > 0) waiting[ticket.id] = unmet;
  }
  return { tickets, count: tickets.length, waiting };
}
