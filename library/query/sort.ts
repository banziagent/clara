/**
 * Ordering. Each sort key is read once for every ticket into a column, and the sort then
 * compares positions in those columns, so no ticket field is parsed twice.
 */
import { sprintNumber, ticketNumber } from '../model/ids.js';
import { PRIORITIES, STATUSES, TICKET_TYPES, type Ticket } from '../model/types.js';
import type { SortKey, SortKeyName } from './types.js';

/** Compares two tickets by their position in the input. Negative puts the first one first. */
type Order = (left: number, right: number) => number;

type Column = (tickets: readonly Ticket[], descending: boolean) => Order;

/**
 * A column of values of one kind. A ticket whose value is missing sorts last in both
 * directions, so reversing a key never moves the tickets without the value to the top.
 */
function by<V>(
  read: (ticket: Ticket) => V,
  missing: (value: V) => boolean,
  less: (left: V, right: V) => boolean,
): Column {
  return (tickets, descending) => {
    const values = tickets.map(read);
    const sign = descending ? -1 : 1;
    return (left, right) => {
      const a = values[left] as V;
      const b = values[right] as V;
      const gap = Number(missing(a)) - Number(missing(b));
      if (gap !== 0 || missing(a)) return gap;
      if (less(a, b)) return -sign;
      return less(b, a) ? sign : 0;
    };
  };
}

/** A column of numbers. NaN stands for a missing value. */
function byNumber(read: (ticket: Ticket) => number): Column {
  return by(read, Number.isNaN, (left, right) => left < right);
}

/** A column of text, compared unit by unit with no locale rules. */
function byText(read: (ticket: Ticket) => string | undefined): Column {
  return by(
    read,
    (value) => value === undefined,
    (left, right) => (left as string) < (right as string),
  );
}

/** A column of dates. A missing date reads as NaN. */
function byDate(read: (ticket: Ticket) => string | undefined): Column {
  return byNumber((ticket) => Date.parse(read(ticket) ?? ''));
}

/** A full record on purpose: adding a sort key without saying how it orders does not compile. */
const COLUMNS: Record<SortKeyName, Column> = {
  priority: byNumber((ticket) => PRIORITIES.indexOf(ticket.priority)),
  rank: byText((ticket) => ticket.rank),
  created: byDate((ticket) => ticket.created),
  updated: byDate((ticket) => ticket.updated),
  started: byDate((ticket) => ticket.started),
  completed: byDate((ticket) => ticket.completed),
  due: byDate((ticket) => ticket.due),
  points: byNumber((ticket) => ticket.points ?? Number.NaN),
  id: byNumber((ticket) => ticketNumber(ticket.id)),
  title: byText((ticket) => ticket.title.toLowerCase()),
  status: byNumber((ticket) => STATUSES.indexOf(ticket.status)),
  type: byNumber((ticket) => TICKET_TYPES.indexOf(ticket.type)),
  assignee: byText((ticket) => ticket.assignee?.toLowerCase()),
  // An id that is not a sprint id counts as no sprint.
  sprint: byNumber((ticket) => sprintNumber(ticket.sprint ?? '') || Number.NaN),
};

/** What breaks a tie, and the whole order when there is no `sort:`. */
const TIE_BREAKERS: readonly SortKey[] = [
  { key: 'priority', descending: false },
  { key: 'rank', descending: false },
  { key: 'id', descending: false },
];

/**
 * Returns the tickets in the order the sort keys ask for, as a new array. Tickets that are
 * equal on every key, and all tickets when there are no keys, fall back to priority (p0
 * first), then rank, then ticket number. Tickets equal on all of that keep their input order,
 * so the result is the same every time.
 */
export function sortTickets<T extends Ticket>(
  tickets: readonly T[],
  sort: readonly SortKey[],
): T[] {
  const orders = [...sort, ...TIE_BREAKERS].map((key) => COLUMNS[key.key](tickets, key.descending));
  const positions = tickets.map((_ticket, index) => index);
  positions.sort((left, right) => {
    for (const order of orders) {
      const result = order(left, right);
      if (result !== 0) return result;
    }
    return left - right;
  });
  return positions.map((position) => tickets[position] as T);
}
