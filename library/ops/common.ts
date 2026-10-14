/**
 * Pieces every group of operations shares: the schemas of what they return, the input
 * fields they have in common, and the checks that several of them make.
 */
import { z } from 'zod';
import { fail } from '../errors.js';
import { effectiveEvents } from '../log/log.js';
import { activeSprintOf } from '../model/board.js';
import {
  configSchema,
  eventSchema,
  releaseFrontSchema,
  sprintFrontSchema,
  ticketFrontSchema,
  timestampSchema,
} from '../model/schemas.js';
import type { Event, Status, Ticket } from '../model/types.js';
import { mustParseQuery } from '../query/parser.js';
import { runQuery } from '../query/run.js';
import { holderOf, isStale, wipLimitHit, wipWarning } from '../rules/claims.js';
import { isReady } from '../rules/ready.js';
import type { Transaction } from './tx.js';

const extraSchema = z.record(z.string(), z.unknown()).optional();

export const ticketOut = ticketFrontSchema.extend({
  updated: timestampSchema,
  body: z.string(),
  extra: extraSchema,
});
export const sprintOut = sprintFrontSchema.extend({ body: z.string(), extra: extraSchema });
export const releaseOut = releaseFrontSchema.extend({ body: z.string(), extra: extraSchema });
export const eventOut = eventSchema;
export const configOut = configSchema.extend({ extra: extraSchema });

/** A ticket id as a caller writes it: `12`, `gen-12` or `GEN-12`. */
export const idIn = z.string().trim().min(1, 'must not be empty').max(40, 'must be a ticket id');

/** A sprint id as a caller writes it: `3`, `s3` or `S3`. */
export const sprintIn = z
  .string()
  .trim()
  .min(1, 'must not be empty')
  .max(12, 'must be a sprint id');

/** Text a person or agent writes: a comment, an answer, a summary. */
export const textIn = z
  .string()
  .trim()
  .min(1, 'must not be empty')
  .max(20_000, 'must be at most 20000 characters');

/** A ticket and what the operation wants the caller to know about it. */
export const ticketResult = z.object({ ticket: ticketOut });

/**
 * Agents act only on tickets they hold. People may act on any ticket; the log records who
 * did what.
 */
export function requireHolder(tx: Transaction, ticket: Ticket): void {
  if (!tx.isAgent) return;
  const holder = holderOf(ticket);
  if (holder === tx.actor) return;
  throw fail(
    'NOT_HOLDER',
    holder === undefined
      ? `${ticket.id} is not held by anyone, so ${tx.actor} cannot do that.`
      : `${ticket.id} is held by ${holder}, not ${tx.actor}.`,
    holder === undefined
      ? `Claim it first with \`clara claim ${ticket.id}\`.`
      : 'Only the holder can do that. Pick another ticket with `clara next`.',
    { ticket: ticket.id, holder: holder ?? null },
  );
}

/** WIP limits warn people and stop agents (rule 12). */
export function checkWip(tx: Transaction, ticket: Ticket, status: Status): void {
  const hit = wipLimitHit(tx.config, tx.liveTickets().values(), ticket, status);
  if (hit === undefined) return;
  if (tx.isAgent) {
    throw fail(
      'WIP_LIMIT',
      `${status} is full: ${hit.count} of ${hit.limit} tickets.`,
      'Finish something there first. The limit is `wip_limits` in config.json.',
      { ticket: ticket.id, status, limit: hit.limit, count: hit.count },
    );
  }
  tx.warn(wipWarning(hit));
}

/** Who completed the ticket most recently, by the log: the author of the work in review. */
export function authorOf(events: readonly Event[], ticket: string): string | undefined {
  let author: string | undefined;
  for (const event of events) {
    if (event.ticket === ticket && event.kind === 'completed') author = event.actor;
  }
  return author;
}

/** The effective log with this transaction's events after it. */
export async function history(tx: Transaction): Promise<Event[]> {
  return effectiveEvents(await tx.allEvents());
}

/** A refusal for a ticket that is not where an operation needs it. */
export function wrongStatus(
  code: 'BLOCK_STATUS' | 'ANSWER_STATUS' | 'COMPLETE_STATUS' | 'MOVE_NOT_ALLOWED',
  ticket: Ticket,
  wanted: string,
  hint: string,
): never {
  throw fail(code, `${ticket.id} is ${ticket.status}; ${wanted}.`, hint, {
    ticket: ticket.id,
    status: ticket.status,
  });
}

/**
 * The tickets a query matches (docs/QUERY.md), live ones and, with `archived`, archived ones
 * too, in the order the query asks for. `is:mine` means the caller.
 */
export function queryTickets(tx: Transaction, text: string, archived = false): Ticket[] {
  const query = mustParseQuery(text);
  const pool = [...tx.liveTickets().values()];
  if (archived) pool.push(...tx.archivedTickets().values());
  return runQuery(query, pool, {
    now: tx.now,
    me: tx.actor,
    activeSprint: activeSprintOf(tx.sprints().values())?.id,
    key: tx.config.key,
    isReady: (ticket) => isReady(ticket, tx.lookup, tx.actor),
    isStale: (ticket) => isStale(ticket, tx.config, tx.now),
  });
}
