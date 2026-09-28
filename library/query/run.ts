/** Runs a whole query: filter, then sort, then limit. */
import type { Ticket } from '../model/types.js';
import { compileQuery } from './evaluate.js';
import { sortTickets } from './sort.js';
import type { Query, QueryContext } from './types.js';

/**
 * Returns the tickets that match the query, in the order its `sort:` asks for (or the default
 * order), cut to its `limit:`. The input is left as it was.
 */
export function runQuery<T extends Ticket>(
  query: Query,
  tickets: readonly T[],
  context: QueryContext,
): T[] {
  const matches = compileQuery(query, context);
  const sorted = sortTickets(
    tickets.filter((ticket) => matches(ticket)),
    query.sort,
  );
  return query.limit === undefined ? sorted : sorted.slice(0, query.limit);
}
