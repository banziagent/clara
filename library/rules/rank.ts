/**
 * The order of tickets: one order for the whole board, of which a column, a sprint or a list
 * shows its part. A rank is a string of `0-9a-z` that sorts as plain text, so a card can be
 * dropped between two others by writing one file: no other ticket is renumbered, and two
 * people reordering different cards never conflict.
 *
 * New tickets go to the end and "move to top" goes to the start; both step a four-character
 * counter, so ranks stay short however many there are. Only a drop between two neighbours
 * takes the midpoint, which grows by a character about every five drops into the same gap.
 * When a gap has no room left the caller spaces the board out again with `spacedRanks`.
 *
 * Usable ranks never end in `0`: nothing sorts between `a` and `a0`.
 */
import { ticketNumber } from '../model/ids.js';
import type { Ticket } from '../model/types.js';

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;
const HEAD = 4;
const SPACE = BASE ** HEAD;
const STEP = 8;
/** The rank the first ticket gets: the middle of the space, so there is room both ways. */
const MIDDLE = SPACE / 2 + 1;

export const MAX_RANK_LENGTH = 64;

/** True when new ranks can be made next to this one. */
export function isUsableRank(rank: string): boolean {
  return /^[0-9a-z]*$/.test(rank) && !rank.endsWith('0') && rank.length <= MAX_RANK_LENGTH;
}

function digit(text: string, index: number): number {
  return index < text.length ? DIGITS.indexOf(text.charAt(index)) : 0;
}

/** A string strictly between `a` and `b`. Needs `a < b` and no trailing zero on either. */
function midpoint(a: string, b: string | undefined): string {
  if (b !== undefined) {
    let shared = 0;
    while (digit(a, shared) === digit(b, shared)) shared += 1;
    if (shared > 0) return b.slice(0, shared) + midpoint(a.slice(shared), b.slice(shared));
  }
  const low = digit(a, 0);
  const high = b === undefined ? BASE : digit(b, 0);
  if (high - low > 1) return DIGITS.charAt(Math.round((low + high) / 2));
  if (b !== undefined && b.length > 1) return b.slice(0, 1);
  return DIGITS.charAt(low) + midpoint(a.slice(1), undefined);
}

function head(rank: string): number {
  return Number.parseInt(rank.slice(0, HEAD).padEnd(HEAD, '0'), BASE);
}

function fromHead(value: number): string {
  return value.toString(BASE).padStart(HEAD, '0');
}

function fits(rank: string): string | undefined {
  return rank.length <= MAX_RANK_LENGTH ? rank : undefined;
}

/** A rank after `rank`, or the first rank of an empty column. Nothing when there is no room. */
export function rankAfter(rank?: string): string | undefined {
  if (rank === undefined || rank === '') return fromHead(MIDDLE);
  if (!isUsableRank(rank)) return undefined;
  let next = head(rank) + STEP;
  if (next % BASE === 0) next += 1;
  return next < SPACE ? fromHead(next) : fits(midpoint(rank, undefined));
}

/** A rank before `rank`. Nothing when there is no room, as before an empty rank. */
export function rankBefore(rank: string): string | undefined {
  if (rank === '' || !isUsableRank(rank)) return undefined;
  let previous = head(rank) - STEP;
  if (previous % BASE === 0) previous -= 1;
  return previous > 0 ? fromHead(previous) : fits(midpoint('', rank));
}

/**
 * A rank between two neighbours. Leave out `before` to go to the start and `after` to go to
 * the end. Returns nothing when the neighbours leave no room: they are equal, out of order,
 * end in a zero, or the gap is used up. The caller then spaces the board out again.
 */
export function rankBetween(before?: string, after?: string): string | undefined {
  if (after === undefined) return rankAfter(before);
  if (before === undefined || before === '') return rankBefore(after);
  if (!isUsableRank(before) || !isUsableRank(after) || !(before < after)) return undefined;
  return fits(midpoint(before, after));
}

/** Evenly spaced ranks for tickets in order. */
export function spacedRanks(count: number): string[] {
  const ranks: string[] = [];
  // Centre the run on the middle of the space so there is room at both ends.
  let value = Math.max(STEP, MIDDLE - Math.floor(count / 2) * STEP);
  for (let i = 0; i < count; i++) {
    if (value % BASE === 0) value += 1;
    ranks.push(fromHead(value));
    value += STEP;
  }
  return ranks;
}

/** Board order: by rank, then by ticket number so that equal ranks still order the same everywhere. */
export function compareRank(a: Ticket, b: Ticket): number {
  if (a.rank !== b.rank) return a.rank < b.rank ? -1 : 1;
  return ticketNumber(a.id) - ticketNumber(b.id);
}

/** The highest rank among tickets, for putting a new one at the end. */
export function lastRank(tickets: Iterable<Ticket>): string | undefined {
  let last: string | undefined;
  for (const ticket of tickets) {
    if (last === undefined || ticket.rank > last) last = ticket.rank;
  }
  return last;
}
