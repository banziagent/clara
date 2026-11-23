/**
 * Rules 3, 9 and 12: who holds a ticket, when it may be claimed, when a claim has gone
 * stale, and the limits on work in progress.
 */
import { fail } from '../errors.js';
import type { TicketLookup } from '../model/board.js';
import { isAgentActor } from '../model/ids.js';
import type { Config, Status, Ticket } from '../model/types.js';
import { unmetDependencies } from './deps.js';

/** The statuses in which a ticket's assignee is doing, or answering for, the work. */
export const HELD_STATUSES: readonly Status[] = ['in_progress', 'blocked', 'in_review'];

/** Who holds the ticket: its assignee while the work is under way. */
export function holderOf(ticket: Ticket): string | undefined {
  return HELD_STATUSES.includes(ticket.status) ? ticket.assignee : undefined;
}

/** How many tickets are in a status. Epics do not count: they are not work in themselves. */
export function wipCount(tickets: Iterable<Ticket>, status: Status): number {
  let count = 0;
  for (const ticket of tickets) if (ticket.status === status && ticket.type !== 'epic') count += 1;
  return count;
}

export interface WipState {
  status: Status;
  limit: number;
  count: number;
}

/**
 * The limit a ticket would break by entering `status`, if any. A ticket already in the
 * column breaks nothing by staying there.
 */
export function wipLimitHit(
  config: Config,
  tickets: Iterable<Ticket>,
  ticket: Ticket,
  status: Status,
): WipState | undefined {
  const limit = config.wip_limits[status];
  if (limit === undefined || ticket.status === status || ticket.type === 'epic') return undefined;
  const count = wipCount(tickets, status);
  return count >= limit ? { status, limit, count } : undefined;
}

export function wipWarning(hit: WipState): string {
  return `${hit.status} holds ${hit.count} of ${hit.limit} tickets allowed by its WIP limit.`;
}

export interface ClaimCheck {
  /** Things a person should know. An agent is refused instead. */
  warnings: string[];
}

/**
 * Whether `actor` may claim the ticket now. Throws the refusal, or returns the warnings a
 * person gets where an agent would be refused.
 */
export function checkClaim(
  config: Config,
  tickets: ReadonlyMap<string, Ticket>,
  lookup: TicketLookup,
  ticket: Ticket,
  actor: string,
): ClaimCheck {
  const agent = isAgentActor(actor);
  const id = ticket.id;
  const details = { ticket: id };

  if (ticket.type === 'epic') {
    throw fail(
      'CLAIM_EPIC',
      `${id} is an epic and cannot be claimed.`,
      'Claim one of the tickets inside it. An epic is done when all of them are.',
      details,
    );
  }
  const holder = holderOf(ticket);
  if (holder !== undefined) {
    throw fail(
      'CLAIM_HELD',
      holder === actor ? `You already hold ${id}.` : `${id} is held by ${holder}.`,
      holder === actor
        ? `Carry on with it, or give it back with \`clara release ${id}\`.`
        : 'Pick another ticket with `clara next`, or ask them to release it.',
      { ...details, holder },
    );
  }
  if (ticket.assignee !== undefined && ticket.assignee !== actor) {
    throw fail(
      'CLAIM_HELD',
      `${id} is assigned to ${ticket.assignee}.`,
      'Pick another ticket with `clara next`, or ask a person to reassign it.',
      { ...details, holder: ticket.assignee },
    );
  }
  if (ticket.status === 'backlog' && agent) {
    throw fail(
      'CLAIM_BACKLOG',
      `${id} is still in the backlog.`,
      `Agents take work from todo. When it is ready to start, move it there with \`clara move ${id} todo\` and claim it again.`,
      details,
    );
  }
  if (ticket.status !== 'todo' && ticket.status !== 'backlog') {
    throw fail(
      'CLAIM_STATUS',
      `${id} is ${ticket.status} and cannot be claimed.`,
      ticket.status === 'done'
        ? 'It is finished. A person can reopen it by moving it back to todo.'
        : 'Only a ticket in todo can be claimed.',
      { ...details, status: ticket.status },
    );
  }
  const unmet = unmetDependencies(ticket, lookup);
  if (unmet.length > 0) {
    throw fail(
      'CLAIM_DEPENDENCY',
      `${id} waits for ${unmet.join(', ')}.`,
      'Finish what it depends on first, or remove the dependency if it no longer holds.',
      { ...details, waiting_for: unmet },
    );
  }
  const warnings: string[] = [];
  const hit = wipLimitHit(config, tickets.values(), ticket, 'in_progress');
  if (hit) {
    if (agent) {
      throw fail(
        'CLAIM_WIP_LIMIT',
        `in_progress is full: ${hit.count} of ${hit.limit} tickets.`,
        'Finish or release something in progress first. The limit is `wip_limits` in config.json.',
        { ...details, limit: hit.limit, count: hit.count },
      );
    }
    warnings.push(wipWarning(hit));
  }
  return { warnings };
}

/**
 * Rule 9. A claim is stale when an agent holds a ticket in progress and nothing has happened
 * on it for `stale_after_minutes`. Blocked tickets and tickets in review wait for a person,
 * so they never go stale.
 */
export function isStale(
  ticket: Ticket,
  config: Pick<Config, 'stale_after_minutes'>,
  now: Date,
): boolean {
  if (ticket.status !== 'in_progress' || !isAgentActor(ticket.assignee)) return false;
  return now.getTime() - Date.parse(ticket.updated) > config.stale_after_minutes * 60_000;
}
