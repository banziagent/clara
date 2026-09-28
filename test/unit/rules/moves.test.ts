import { describe, expect, it } from 'vitest';
import type { ClaraError } from '../../../library/errors.js';
import { STATUSES } from '../../../library/model/types.js';
import {
  AGENT_MOVES,
  agentMayMove,
  allowedMoves,
  assertAgentMove,
} from '../../../library/rules/moves.js';

function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    return error as ClaraError;
  }
  throw new Error('Expected a refusal.');
}

describe('rule 1: the agent move table', () => {
  it('is the table in the brief, exactly', () => {
    expect(AGENT_MOVES).toEqual({
      backlog: ['todo'],
      todo: ['in_progress', 'backlog'],
      in_progress: ['in_review', 'blocked', 'todo'],
      blocked: ['in_progress', 'todo'],
      in_review: ['in_progress'],
      done: [],
    });
  });

  it('never lets an agent move anything to done, from anywhere', () => {
    for (const from of STATUSES) expect(agentMayMove(from, 'done')).toBe(false);
  });

  it('never lets an agent move a finished ticket', () => {
    for (const to of STATUSES) expect(agentMayMove('done', to)).toBe(false);
  });

  it('never counts staying put as a move', () => {
    for (const status of STATUSES) expect(agentMayMove(status, status)).toBe(false);
  });

  it('lets a person move a ticket anywhere else', () => {
    for (const from of STATUSES) {
      expect(allowedMoves(false, from)).toEqual(STATUSES.filter((status) => status !== from));
    }
    expect(allowedMoves(true, 'in_review')).toEqual(['in_progress']);
    expect(allowedMoves(true, 'done')).toEqual([]);
  });

  it('gives a copy of the table, so a caller cannot change the rule', () => {
    allowedMoves(true, 'todo').push('done');
    expect(AGENT_MOVES.todo).toEqual(['in_progress', 'backlog']);
  });

  it('passes an allowed move', () => {
    expect(() => assertAgentMove('GEN-1', 'todo', 'in_progress')).not.toThrow();
  });

  it('refuses a move to done and says how work is finished', () => {
    const error = caught(() => assertAgentMove('GEN-1', 'in_review', 'done'));
    expect(error.code).toBe('MOVE_NOT_ALLOWED');
    expect(error.exitCode).toBe(3);
    expect(error.message).toBe('An agent cannot move GEN-1 from in_review to done.');
    expect(error.hint).toContain('clara complete');
    expect(error.details).toEqual({
      ticket: 'GEN-1',
      from: 'in_review',
      to: 'done',
      allowed: ['in_progress'],
    });
  });

  it('refuses a move out of done and says a person reopens', () => {
    const error = caught(() => assertAgentMove('GEN-1', 'done', 'todo'));
    expect(error.hint).toBe('A finished ticket stays finished. Ask a person to reopen it.');
  });

  it('refuses a move the table lacks and lists the ones it has', () => {
    const error = caught(() => assertAgentMove('GEN-1', 'backlog', 'in_progress'));
    expect(error.hint).toBe('From backlog an agent may move a ticket to: todo.');
  });
});
