import { describe, expect, it } from 'vitest';
import type { ClaraError } from '../../../library/errors.js';
import type { ReviewMode } from '../../../library/model/types.js';
import { REVIEW_MODES } from '../../../library/model/types.js';
import type { ApprovalInput } from '../../../library/rules/review.js';
import { checkApproval, checkChangesRequest } from '../../../library/rules/review.js';
import { makeConfig, makeTicket } from '../../helpers/factory.js';

function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    return error as ClaraError;
  }
  throw new Error('Expected a refusal.');
}

const inReview = makeTicket({ status: 'in_review', assignee: 'agent:claude' });

function input(
  mode: ReviewMode,
  actor: string,
  extra: Partial<ApprovalInput> = {},
  reviewer: string | null = null,
): ApprovalInput {
  return { config: makeConfig({ review: { mode, reviewer } }), ticket: inReview, actor, ...extra };
}

describe('rule 2: approval', () => {
  it('needs the ticket to be in review, whoever asks', () => {
    for (const status of ['backlog', 'todo', 'in_progress', 'blocked', 'done'] as const) {
      const error = caught(() =>
        checkApproval({ ...input('human', 'sherwin'), ticket: makeTicket({ status }) }),
      );
      expect(error.code).toBe('APPROVE_STATUS');
      expect(error.details).toEqual({ ticket: 'GEN-1', status });
    }
  });

  it('lets a person approve in every mode', () => {
    for (const mode of REVIEW_MODES) {
      expect(checkApproval(input(mode, 'sherwin'))).toEqual({ self: false });
    }
  });

  it('records when a person approves their own work', () => {
    const own = makeTicket({ status: 'in_review', assignee: 'sherwin' });
    expect(checkApproval({ ...input('human', 'sherwin'), ticket: own })).toEqual({ self: true });
    expect(checkApproval(input('human', 'sherwin', { author: 'sherwin' }))).toEqual({ self: true });
  });

  it('never lets an agent approve its own work, in any mode', () => {
    for (const mode of REVIEW_MODES) {
      const error = caught(() => checkApproval(input(mode, 'agent:claude')));
      expect(error.code).toBe('APPROVE_SELF');
      expect(error.message).toBe('agent:claude did the work on GEN-1 and cannot approve it.');
    }
  });

  it('knows the author from the log even after the ticket was reassigned', () => {
    const reassigned = makeTicket({ status: 'in_review', assignee: 'agent:codex' });
    const error = caught(() =>
      checkApproval({
        ...input('agent', 'agent:claude', { author: 'agent:claude' }),
        ticket: reassigned,
      }),
    );
    expect(error.code).toBe('APPROVE_SELF');
  });

  it('refuses an agent where a person has to approve', () => {
    const error = caught(() => checkApproval(input('human', 'agent:codex')));
    expect(error.code).toBe('APPROVE_MODE');
    expect(error.message).toBe('GEN-1 needs a person to approve it.');
    expect(error.details).toEqual({ ticket: 'GEN-1', mode: 'human' });
  });

  it('refuses an agent where the checks approve', () => {
    const error = caught(() => checkApproval(input('gates', 'agent:codex')));
    expect(error.code).toBe('APPROVE_MODE');
    expect(error.message).toBe('GEN-1 is approved by its checks, not by an agent.');
  });

  it('lets another agent approve where agents review', () => {
    expect(checkApproval(input('agent', 'agent:codex'))).toEqual({ self: false });
  });

  it('lets only the named reviewer approve when the board names one', () => {
    expect(checkApproval(input('agent', 'agent:codex', {}, 'codex'))).toEqual({ self: false });
    const error = caught(() => checkApproval(input('agent', 'agent:gemini', {}, 'codex')));
    expect(error.code).toBe('APPROVE_MODE');
    expect(error.message).toBe('Only agent:codex reviews on this board.');
    expect(error.details).toEqual({ ticket: 'GEN-1', mode: 'agent', reviewer: 'agent:codex' });
  });

  it('lets the checks approve only where the board says they do', () => {
    expect(checkApproval(input('gates', 'system', { system: 'gates' }))).toEqual({ self: false });
    for (const mode of ['human', 'agent'] as const) {
      const error = caught(() => checkApproval(input(mode, 'system', { system: 'gates' })));
      expect(error.code).toBe('APPROVE_MODE');
      expect(error.message).toBe(
        `GEN-1 cannot be approved by its checks while review.mode is ${mode}.`,
      );
    }
  });

  it('lets a merge approve only where a person reviews', () => {
    expect(checkApproval(input('human', 'system', { system: 'merge' }))).toEqual({ self: false });
    for (const mode of ['agent', 'gates'] as const) {
      const error = caught(() => checkApproval(input(mode, 'system', { system: 'merge' })));
      expect(error.code).toBe('APPROVE_MODE');
      expect(error.message).toBe(
        `GEN-1 cannot be approved by a merge while review.mode is ${mode}.`,
      );
    }
  });

  it('still needs the ticket in review when the system approves', () => {
    const error = caught(() =>
      checkApproval({ ...input('gates', 'system', { system: 'gates' }), ticket: makeTicket() }),
    );
    expect(error.code).toBe('APPROVE_STATUS');
  });
});

describe('sending work back from review', () => {
  it('needs the ticket to be in review', () => {
    const error = caught(() =>
      checkChangesRequest({ ...input('human', 'sherwin'), ticket: makeTicket() }),
    );
    expect(error.code).toBe('APPROVE_STATUS');
    expect(error.hint).toBe('Changes can only be requested on a ticket in review.');
  });

  it('is open to a person, to the author, and to any agent when no reviewer is named', () => {
    for (const mode of REVIEW_MODES) {
      expect(() => checkChangesRequest(input(mode, 'sherwin'))).not.toThrow();
      expect(() => checkChangesRequest(input(mode, 'agent:claude'))).not.toThrow();
      expect(() => checkChangesRequest(input(mode, 'agent:codex'))).not.toThrow();
    }
    expect(() =>
      checkChangesRequest(input('agent', 'agent:gemini', { author: 'agent:gemini' }, 'codex')),
    ).not.toThrow();
  });

  it('is closed to an agent that is neither the author nor the named reviewer', () => {
    expect(() => checkChangesRequest(input('human', 'agent:codex', {}, 'codex'))).not.toThrow();
    const error = caught(() => checkChangesRequest(input('human', 'agent:gemini', {}, 'codex')));
    expect(error.code).toBe('APPROVE_MODE');
    expect(error.details).toEqual({ ticket: 'GEN-1', reviewer: 'agent:codex' });
  });
});
