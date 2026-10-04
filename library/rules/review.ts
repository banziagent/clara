/**
 * Rule 2. What takes a ticket from `in_review` to `done` depends on `review.mode`:
 *
 *   human   a person approves, or the pull request or commit lands on the base branch
 *   agent   a reviewer agent approves, and it is never the agent that did the work
 *   gates   the checks approve: every one passed on the commit under review
 *
 * A person may approve in every mode, including their own work, which the event records
 * (D-012). An agent never approves its own work in any mode.
 */
import { fail } from '../errors.js';
import { isAgentActor } from '../model/ids.js';
import type { Check, Config, Ticket } from '../model/types.js';

/** How the system came to approve: the checks passed, or the work landed on the base branch. */
export type SystemApproval = 'gates' | 'merge';

export interface ApprovalCheck {
  /** True when a person approved work they did themselves. */
  self: boolean;
}

export interface ApprovalInput {
  config: Config;
  ticket: Ticket;
  /** Who is approving. */
  actor: string;
  /** Who did the work: whoever completed the ticket, when the log says so. */
  author?: string;
  /** Set when Clara itself approves, with the reason. Never set from outside the library. */
  system?: SystemApproval;
}

/** Throws the refusal, or says whether this is a self-approval. */
export function checkApproval(input: ApprovalInput): ApprovalCheck {
  const { config, ticket, actor } = input;
  const id = ticket.id;
  const mode = config.review.mode;
  if (ticket.status !== 'in_review') {
    throw fail(
      'APPROVE_STATUS',
      `${id} is ${ticket.status}, not in review.`,
      'Only a ticket in review can be approved. Work is sent to review with `clara complete`.',
      { ticket: id, status: ticket.status },
    );
  }

  if (input.system !== undefined) {
    const expected = input.system === 'gates' ? 'gates' : 'human';
    if (mode !== expected) {
      throw fail(
        'APPROVE_MODE',
        `${id} cannot be approved by ${input.system === 'gates' ? 'its checks' : 'a merge'} while review.mode is ${mode}.`,
        'Change `review.mode` in config.json, or have it approved the way that mode asks.',
        { ticket: id, mode },
      );
    }
    return { self: false };
  }

  const authors = new Set<string>();
  if (ticket.assignee !== undefined) authors.add(ticket.assignee);
  if (input.author !== undefined) authors.add(input.author);

  if (!isAgentActor(actor)) return { self: authors.has(actor) };

  if (authors.has(actor)) {
    throw fail(
      'APPROVE_SELF',
      `${actor} did the work on ${id} and cannot approve it.`,
      'Another reviewer has to approve it: a person, or the reviewer agent.',
      { ticket: id, mode },
    );
  }
  if (mode !== 'agent') {
    throw fail(
      'APPROVE_MODE',
      mode === 'human'
        ? `${id} needs a person to approve it.`
        : `${id} is approved by its checks, not by an agent.`,
      mode === 'human'
        ? 'This board has `review.mode: human`. Leave a review comment and wait for a person.'
        : 'This board has `review.mode: gates`. Run `clara verify`; passing checks approve it.',
      { ticket: id, mode },
    );
  }
  const reviewer = config.review.reviewer;
  if (reviewer !== null && actor !== `agent:${reviewer}`) {
    throw fail(
      'APPROVE_MODE',
      `Only agent:${reviewer} reviews on this board.`,
      'The reviewer is `review.reviewer` in config.json.',
      { ticket: id, mode, reviewer: `agent:${reviewer}` },
    );
  }
  return { self: false };
}

/**
 * Who may send a ticket back from review. Sending work back is the safe direction, so a
 * person always may, and so may the agent that did the work. Another agent may when the
 * board names no reviewer, or names that agent.
 */
export function checkChangesRequest(input: ApprovalInput): void {
  const { ticket, actor } = input;
  if (ticket.status !== 'in_review') {
    throw fail(
      'APPROVE_STATUS',
      `${ticket.id} is ${ticket.status}, not in review.`,
      'Changes can only be requested on a ticket in review.',
      { ticket: ticket.id, status: ticket.status },
    );
  }
  if (!isAgentActor(actor) || actor === ticket.assignee || actor === input.author) return;
  const reviewer = input.config.review.reviewer;
  if (reviewer !== null && actor !== `agent:${reviewer}`) {
    throw fail(
      'APPROVE_MODE',
      `Only agent:${reviewer} reviews on this board.`,
      'The reviewer is `review.reviewer` in config.json.',
      { ticket: ticket.id, reviewer: `agent:${reviewer}` },
    );
  }
}

/** What a recorded check run proves about the board's checks as they are now. */
export interface RunVerdict {
  /** Every check the board has now ran, and every check that ran passed. */
  passed: boolean;
  /** Checks the board has now that the run has no result for, in config order. */
  missing: string[];
}

/**
 * Judges a `verified` event's data against the board's checks. It is read from the results,
 * never from the run's own `passed` flag alone: a run with no results, or one recorded before
 * a check was added, proves nothing about that check. Data from an older or hand-written line
 * that is not the shape `verify.record` writes passes nothing.
 */
export function judgeRun(data: unknown, checks: readonly Pick<Check, 'name'>[]): RunVerdict {
  const results = (data as { results?: unknown } | null | undefined)?.results;
  const ran = new Set<string>();
  let allPassed = Array.isArray(results) && results.length > 0;
  for (const result of Array.isArray(results) ? results : []) {
    const { name, passed } = (result ?? {}) as { name?: unknown; passed?: unknown };
    if (passed !== true) allPassed = false;
    if (typeof name === 'string') ran.add(name);
  }
  const missing = checks.map((check) => check.name).filter((name) => !ran.has(name));
  const flag = (data as { passed?: unknown } | null | undefined)?.passed === true;
  return { passed: flag && allPassed && missing.length === 0, missing };
}
