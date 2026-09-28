/**
 * Rule 1. People may make any move. Agents follow this table, so that a ticket cannot reach
 * `done` without review and nothing leaves `done` without a person.
 */
import { fail } from '../errors.js';
import type { Status } from '../model/types.js';
import { STATUSES } from '../model/types.js';

export const AGENT_MOVES: Readonly<Record<Status, readonly Status[]>> = {
  backlog: ['todo'],
  todo: ['in_progress', 'backlog'],
  in_progress: ['in_review', 'blocked', 'todo'],
  blocked: ['in_progress', 'todo'],
  in_review: ['in_progress'],
  done: [],
};

export function agentMayMove(from: Status, to: Status): boolean {
  return AGENT_MOVES[from].includes(to);
}

/** Where a ticket in `from` may go next. */
export function allowedMoves(agent: boolean, from: Status): Status[] {
  return agent ? [...AGENT_MOVES[from]] : STATUSES.filter((status) => status !== from);
}

/** Throws `MOVE_NOT_ALLOWED` when the table does not let an agent make this move. */
export function assertAgentMove(id: string, from: Status, to: Status): void {
  if (agentMayMove(from, to)) return;
  const allowed = AGENT_MOVES[from];
  const hint =
    to === 'done'
      ? 'Agents never move a ticket to done. Finish with `clara complete`, then it is reviewed.'
      : allowed.length === 0
        ? 'A finished ticket stays finished. Ask a person to reopen it.'
        : `From ${from} an agent may move a ticket to: ${allowed.join(', ')}.`;
  throw fail('MOVE_NOT_ALLOWED', `An agent cannot move ${id} from ${from} to ${to}.`, hint, {
    ticket: id,
    from,
    to,
    allowed: [...allowed],
  });
}
