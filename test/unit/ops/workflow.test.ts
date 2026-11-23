import { describe, expect, it } from 'vitest';
import { configSet } from '../../../library/ops/project.js';
import { ticketAssign, ticketGet, ticketUpdate } from '../../../library/ops/tickets.js';
import {
  ticketAnswer,
  ticketApprove,
  ticketBlock,
  ticketCheckpoint,
  ticketClaim,
  ticketComment,
  ticketComplete,
  ticketMove,
  ticketReject,
  ticketRelease,
  ticketRequestChanges,
  verifyRecord,
} from '../../../library/ops/workflow.js';
import {
  AGENT,
  OTHER_AGENT,
  OTHER_PERSON,
  PERSON,
  type TestBoard,
  testBoard,
} from '../../helpers/board.js';

const COMMIT = '3f9c2a17be04d1c58e6a0f2b9d4e7c1a5b8f6e20';
const CHECKS = [{ name: 'test', run: 'npm test', timeout_s: 600 }];
const passing = (commit = COMMIT) => ({
  results: [{ name: 'test', passed: true, exit_code: 0, duration_ms: 4200, tail: 'ok' }],
  commit,
});

/** A ticket claimed by `agent`, in progress. */
async function started(board: TestBoard, agent = AGENT, input: Record<string, unknown> = {}) {
  const id = await board.create('Add email sign-in', input);
  await board.run(ticketClaim, agent, { id });
  return id;
}

/** Rewrites the data of the newest event of a kind, as another tool or a hand edit could. */
async function editNewest(
  board: TestBoard,
  kind: string,
  edit: (data: Record<string, unknown>) => void,
) {
  const [path, text] = Object.entries(board.storage.snapshot()).find(([name]) =>
    name.startsWith('activity/'),
  ) as [string, string];
  const lines = text.trimEnd().split('\n');
  const at = lines.findLastIndex((line) => JSON.parse(line).kind === kind);
  const event = JSON.parse(lines[at] as string);
  edit(event.data);
  lines[at] = JSON.stringify(event);
  await board.storage.commit([{ type: 'write', path, content: `${lines.join('\n')}\n` }], 'edit');
}

/** A ticket `agent` worked on and sent to review. */
async function inReview(board: TestBoard, agent = AGENT) {
  const id = await started(board, agent);
  await board.run(ticketComplete, agent, { id, summary: 'Magic links, with a 15 minute expiry.' });
  return id;
}

describe('ticket.claim', () => {
  it('assigns and starts in one step', async () => {
    const board = testBoard();
    const id = await started(board);
    const ticket = await board.ticket(id);
    expect(ticket).toMatchObject({ status: 'in_progress', assignee: AGENT });
    expect(ticket.started).toBeDefined();
    expect((await board.events()).at(-1)).toMatchObject({
      kind: 'claimed',
      actor: AGENT,
      data: { from: 'todo', to: 'in_progress', assignee: AGENT },
    });
  });

  it('refuses work someone else holds, and names them', async () => {
    const board = testBoard();
    const id = await started(board);
    const error = await board.refuse(ticketClaim, OTHER_AGENT, { id });
    expect(error.code).toBe('CLAIM_HELD');
    expect(error.message).toContain(AGENT);
  });

  it('refuses work whose dependencies are not done', async () => {
    const board = testBoard();
    const schema = await board.create('Schema');
    const api = await board.create('API', { depends_on: [schema] });
    expect((await board.refuse(ticketClaim, AGENT, { id: api })).code).toBe('CLAIM_DEPENDENCY');
  });

  it('refuses agents the backlog, and anyone an epic', async () => {
    const board = testBoard();
    const idea = await board.create('Maybe later', { status: 'backlog' });
    expect((await board.refuse(ticketClaim, AGENT, { id: idea })).code).toBe('CLAIM_BACKLOG');
    const epic = await board.create('Sign-in', { type: 'epic' });
    expect((await board.refuse(ticketClaim, PERSON, { id: epic })).code).toBe('CLAIM_EPIC');
  });

  it('refuses an agent past the WIP limit, and warns a person', async () => {
    const board = testBoard({ wip_limits: { in_progress: 1 } });
    await started(board);
    const second = await board.create('Second');
    expect((await board.refuse(ticketClaim, OTHER_AGENT, { id: second })).code).toBe(
      'CLAIM_WIP_LIMIT',
    );
    const { warnings } = await board.run(ticketClaim, PERSON, { id: second });
    expect(warnings.join(' ')).toContain('WIP');
  });
});

describe('ticket.release', () => {
  it('returns started work to todo with nobody on it', async () => {
    const board = testBoard();
    const id = await started(board);
    await board.run(ticketRelease, AGENT, { id, note: 'Out of budget for this session.' });
    const ticket = await board.ticket(id);
    expect(ticket.status).toBe('todo');
    expect(ticket.assignee).toBeUndefined();
    expect((await board.events()).at(-1)?.data).toEqual({
      from: 'in_progress',
      to: 'todo',
      assignee: null,
      was: AGENT,
      note: 'Out of budget for this session.',
    });
  });

  it('only clears the assignee of work that has not started', async () => {
    const board = testBoard();
    const id = await board.create('Assigned');
    await board.run(ticketAssign, PERSON, { id, assignee: AGENT });
    await board.run(ticketRelease, AGENT, { id });
    expect(await board.ticket(id)).toMatchObject({ status: 'todo' });
    expect((await board.events()).at(-1)?.data).toEqual({ assignee: null, was: AGENT });
  });

  it('does nothing to a ticket nobody holds', async () => {
    const board = testBoard();
    const id = await board.create('Free');
    expect((await board.run(ticketRelease, PERSON, { id })).changed).toBe(false);
  });

  it('lets an agent release only its own work', async () => {
    const board = testBoard();
    const id = await started(board);
    expect((await board.refuse(ticketRelease, OTHER_AGENT, { id })).code).toBe('NOT_HOLDER');
    expect((await board.run(ticketRelease, PERSON, { id })).changed).toBe(true);
  });

  it('leaves work in review and done to review and reopening', async () => {
    const board = testBoard();
    const id = await inReview(board);
    const error = await board.refuse(ticketRelease, AGENT, { id });
    expect(error.code).toBe('MOVE_NOT_ALLOWED');
    expect(error.hint).toContain('clara approve');
  });
});

describe('ticket.block and ticket.answer', () => {
  it('stops work on a question, and the answer resumes it with the same holder', async () => {
    const board = testBoard();
    const id = await started(board);
    await board.run(ticketBlock, AGENT, {
      id,
      reason: 'The spec does not say how long a link lives.',
      question: 'Should sign-in links expire after 15 minutes or an hour?',
    });
    expect(await board.ticket(id)).toMatchObject({
      status: 'blocked',
      blocked_question: 'Should sign-in links expire after 15 minutes or an hour?',
    });
    await board.run(ticketAnswer, PERSON, { id, answer: '15 minutes.' });
    const ticket = await board.ticket(id);
    expect(ticket).toMatchObject({ status: 'in_progress', assignee: AGENT });
    expect(ticket.blocked_question).toBeUndefined();
    expect((await board.events()).at(-1)?.data).toEqual({
      from: 'blocked',
      to: 'in_progress',
      answer: '15 minutes.',
      question: 'Should sign-in links expire after 15 minutes or an hour?',
    });
  });

  it('blocks only work in progress, held by the agent asking', async () => {
    const board = testBoard();
    const id = await started(board);
    const input = { id, reason: 'r', question: 'q?' };
    expect((await board.refuse(ticketBlock, OTHER_AGENT, input)).code).toBe('NOT_HOLDER');
    await board.run(ticketBlock, AGENT, input);
    const again = await board.refuse(ticketBlock, AGENT, input);
    expect(again.code).toBe('BLOCK_STATUS');
    expect(again.hint).toContain('blocked already');
  });

  it('answers only blocked tickets, for a person or an agent passing on their answer', async () => {
    const board = testBoard();
    const id = await started(board);
    expect((await board.refuse(ticketAnswer, PERSON, { id, answer: 'Yes.' })).code).toBe(
      'ANSWER_STATUS',
    );
    expect((await board.refuse(ticketAnswer, AGENT, { id, answer: 'Yes.' })).code).toBe(
      'ANSWER_STATUS',
    );
  });
});

describe('ticket.comment', () => {
  it('records mentions, and warns about names nobody has', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in');
    const { value, warnings } = await board.run(ticketComment, AGENT, {
      id,
      text: '@bharat can you check the copy? cc @nobody',
    });
    expect(value.mentions).toEqual(['bharat', 'nobody']);
    expect(warnings).toEqual(["@nobody is not in config.json's people."]);
    expect((await board.events()).at(-1)?.data).toEqual({
      text: '@bharat can you check the copy? cc @nobody',
      mentions: ['bharat', 'nobody'],
    });
  });
});

describe('ticket.checkpoint', () => {
  it('rewrites the handoff and ticks criteria by number, from 1', async () => {
    const board = testBoard();
    const id = await started(board, AGENT, { criteria: ['Links sign you in', 'Links expire'] });
    await board.run(ticketCheckpoint, AGENT, {
      id,
      handoff: 'Links work. Expiry is next; see auth/links.ts.',
      done: [1],
    });
    const { value } = await board.run(ticketGet, AGENT, { id });
    expect(value.criteria.map((criterion) => criterion.done)).toEqual([true, false]);
    expect(value.ticket.body).toContain(
      '## Handoff\n\nLinks work. Expiry is next; see auth/links.ts.',
    );
    expect((await board.events()).at(-1)?.data).toEqual({ handoff: true, ticked: [1] });
  });

  it('refuses a criterion that does not exist, saying how many there are', async () => {
    const board = testBoard();
    const id = await started(board, AGENT, { criteria: ['Only one'] });
    const error = await board.refuse(ticketCheckpoint, AGENT, { id, done: [2] });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toBe(`${id} has 1 acceptance criterion; there is no number 2.`);
  });

  it('does nothing when the handoff says the same thing', async () => {
    const board = testBoard();
    const id = await started(board);
    await board.run(ticketCheckpoint, AGENT, { id, handoff: 'Halfway.' });
    expect((await board.run(ticketCheckpoint, AGENT, { id, handoff: 'Halfway.' })).changed).toBe(
      false,
    );
  });

  it('is for the holder', async () => {
    const board = testBoard();
    const id = await started(board);
    expect(
      (await board.refuse(ticketCheckpoint, OTHER_AGENT, { id, handoff: 'Mine now.' })).code,
    ).toBe('NOT_HOLDER');
  });
});

describe('ticket.complete', () => {
  it('sends work in progress to review with a summary, and warns about open criteria', async () => {
    const board = testBoard();
    const id = await started(board, AGENT, { criteria: ['Links sign you in'] });
    const { warnings } = await board.run(ticketComplete, AGENT, {
      id,
      summary: 'Magic links.',
      commit: COMMIT.slice(0, 7).toUpperCase(),
      pr: 'https://github.com/acme/genesis/pull/42',
    });
    expect(warnings).toEqual([`1 of 1 acceptance criteria on ${id} are not ticked.`]);
    expect(await board.ticket(id)).toMatchObject({
      status: 'in_review',
      pr: 'https://github.com/acme/genesis/pull/42',
    });
    expect((await board.events()).at(-1)?.data).toEqual({
      from: 'in_progress',
      to: 'in_review',
      summary: 'Magic links.',
      commit: COMMIT.slice(0, 7),
      pr: 'https://github.com/acme/genesis/pull/42',
    });
  });

  it('records the branch handed in, which is what approving lands', async () => {
    const board = testBoard();
    const id = await started(board, AGENT);
    await board.run(ticketUpdate, AGENT, { id, branch: 'clara/APP-1-sign-in' });
    await board.run(ticketComplete, AGENT, { id, summary: 'Magic links.', commit: COMMIT });
    expect((await board.events()).at(-1)?.data).toEqual({
      from: 'in_progress',
      to: 'in_review',
      summary: 'Magic links.',
      commit: COMMIT,
      branch: 'clara/APP-1-sign-in',
    });
    // A branch named on completing wins over the one the ticket had.
    const other = await started(board, AGENT);
    await board.run(ticketComplete, AGENT, { id: other, summary: 'S', branch: 'feature/two' });
    expect((await board.events()).at(-1)?.data?.branch).toBe('feature/two');
  });

  it('refuses work that is not in progress, with a hint for each status', async () => {
    const board = testBoard();
    const id = await board.create('Not started');
    const error = await board.refuse(ticketComplete, PERSON, { id, summary: 'Done.' });
    expect(error.code).toBe('COMPLETE_STATUS');
    expect(error.hint).toContain(`clara claim ${id}`);
  });

  describe('when the board has checks', () => {
    it('needs a passing run on the same commit', async () => {
      const board = testBoard({ checks: CHECKS });
      const id = await started(board);
      const complete = (commit?: string) =>
        board.refuse(
          ticketComplete,
          AGENT,
          commit === undefined ? { id, summary: 'S' } : { id, summary: 'S', commit },
        );

      expect((await complete()).message).toContain('without the commit');
      expect((await complete(COMMIT)).message).toContain('have not been run');
      await board.run(verifyRecord, AGENT, { id, ...passing('aaaaaaa') });
      expect((await complete(COMMIT)).message).toContain('ran on aaaaaaa');
      await board.run(verifyRecord, AGENT, {
        id,
        commit: COMMIT,
        results: [{ name: 'test', passed: false, exit_code: 1, duration_ms: 900, tail: 'FAIL' }],
      });
      const failed = await complete(COMMIT);
      expect(failed.code).toBe('COMPLETE_UNVERIFIED');
      expect(failed.message).toContain('failed');
      expect(failed.hint).toContain(`clara verify ${id}`);

      await board.run(verifyRecord, AGENT, { id, ...passing() });
      await board.run(ticketComplete, AGENT, { id, summary: 'S', commit: COMMIT });
      expect((await board.ticket(id)).status).toBe('in_review');
    });

    // Regression (M2 review): a check that printed its environment put the tokens in it into
    // the activity log, which is committed and pushed.
    it('keeps no output of a passing check, and hides secrets in a failing one', async () => {
      const board = testBoard({ checks: CHECKS });
      const id = await started(board);
      const token = 'ghp_FAKE0123456789abcdefFAKE0123456789';
      await board.run(verifyRecord, AGENT, {
        id,
        commit: COMMIT,
        results: [
          { name: 'lint', passed: true, exit_code: 0, duration_ms: 10, tail: `ok ${token}` },
          { name: 'test', passed: false, exit_code: 1, duration_ms: 10, tail: `GH=${token}\nFAIL` },
        ],
      });
      const data = (await board.events()).at(-1)?.data as { results: { tail: string }[] };
      expect(data.results.map((result) => result.tail)).toEqual(['', 'GH=[hidden]\nFAIL']);
      expect(JSON.stringify(board.storage.snapshot())).not.toContain(token);
    });

    // Regression: a run with no results recorded `passed: true`, so recording nothing
    // would have let a ticket through its checks.
    it('refuses to record a run that checked nothing', async () => {
      const board = testBoard({ checks: CHECKS });
      const id = await started(board);
      const empty = await board.refuse(verifyRecord, AGENT, { id, commit: COMMIT, results: [] });
      expect(empty.code).toBe('INVALID_INPUT');
      expect(
        (await board.refuse(ticketComplete, AGENT, { id, summary: 'S', commit: COMMIT })).code,
      ).toBe('COMPLETE_UNVERIFIED');
    });

    // Regression: complete and gates read the run's own `passed` flag, so a run recorded by
    // another tool, or edited, with `passed: true` and no results, counted as passing.
    it('counts no run as passing on its word alone', async () => {
      const board = testBoard({ checks: CHECKS, review: { mode: 'gates', reviewer: null } });
      const id = await started(board);
      await board.run(verifyRecord, AGENT, { id, ...passing() });
      await editNewest(board, 'verified', (data) => {
        data.results = [];
      });
      const refused = await board.refuse(ticketComplete, AGENT, {
        id,
        summary: 'S',
        commit: COMMIT,
      });
      expect(refused.code).toBe('COMPLETE_UNVERIFIED');
      expect(refused.message).toBe(`The checks for ${id} on 3f9c2a17be04 did not include test.`);
      expect((await board.ticket(id)).status).toBe('in_progress');
    });

    it('asks for the checks again when one was added after they ran', async () => {
      const board = testBoard({ checks: CHECKS });
      const id = await started(board);
      await board.run(verifyRecord, AGENT, { id, ...passing() });
      await board.run(ticketComplete, AGENT, { id, summary: 'S', commit: COMMIT });
      const lint = { name: 'lint', run: 'npm run lint', timeout_s: 600 };
      await board.run(configSet, PERSON, { key: 'checks', value: [...CHECKS, lint] });
      await board.run(configSet, PERSON, { key: 'review.mode', value: 'gates' });

      // The run on record has no result for lint, so the checks do not approve it.
      await board.run(verifyRecord, AGENT, { id, ...passing() });
      expect((await board.ticket(id)).status).toBe('in_review');

      const linted = { name: 'lint', passed: true, exit_code: 0, duration_ms: 900, tail: '' };
      const both = [...passing().results, linted];
      const { events } = await board.run(verifyRecord, AGENT, {
        id,
        commit: COMMIT,
        results: both,
      });
      expect(events.map((event) => [event.kind, event.actor])).toEqual([
        ['verified', AGENT],
        ['approved', 'system'],
      ]);
      expect((await board.ticket(id)).status).toBe('done');
    });

    it('approves on passing checks in gates mode, as system, in the same commit', async () => {
      const board = testBoard({ checks: CHECKS, review: { mode: 'gates', reviewer: null } });
      const id = await started(board);
      await board.run(verifyRecord, AGENT, { id, ...passing() });
      const result = await board.run(ticketComplete, AGENT, { id, summary: 'S', commit: COMMIT });
      expect(result.events.map((event) => [event.kind, event.actor])).toEqual([
        ['completed', AGENT],
        ['approved', 'system'],
      ]);
      // The result is the ticket as committed, after Clara's own change, not as handed in.
      expect(result.value.ticket).toEqual(await board.ticket(id));
      expect(result.value.ticket.status).toBe('done');
      expect((await board.ticket(id)).status).toBe('done');
      expect(board.storage.messages.at(-1)).toBe(
        `clara: ${id} completed and 1 more (agent:claude)`,
      );
    });
  });
});

describe('review', () => {
  it('lets a person approve, and records a self-approval', async () => {
    const board = testBoard();
    const id = await started(board, PERSON);
    await board.run(ticketComplete, PERSON, { id, summary: 'Done it myself.' });
    const { warnings } = await board.run(ticketApprove, PERSON, { id, note: 'Small change.' });
    expect(warnings[0]).toContain('your own work');
    const ticket = await board.ticket(id);
    expect(ticket.status).toBe('done');
    expect(ticket.completed).toBeDefined();
    expect((await board.events()).at(-1)?.data).toEqual({
      from: 'in_review',
      to: 'done',
      self: true,
      note: 'Small change.',
    });
  });

  it('never lets an agent approve in human mode, or approve its own work', async () => {
    const board = testBoard();
    const id = await inReview(board);
    expect((await board.refuse(ticketApprove, OTHER_AGENT, { id })).code).toBe('APPROVE_MODE');
    expect((await board.refuse(ticketApprove, AGENT, { id })).code).toBe('APPROVE_SELF');
  });

  it('lets the named reviewer agent approve in agent mode', async () => {
    const board = testBoard({ review: { mode: 'agent', reviewer: 'codex' } });
    const id = await inReview(board);
    await board.run(ticketApprove, OTHER_AGENT, { id });
    expect((await board.ticket(id)).status).toBe('done');
  });

  it('still knows the author after a person reassigns the work in review', async () => {
    const board = testBoard({ review: { mode: 'agent', reviewer: null } });
    const id = await inReview(board);
    await board.run(ticketAssign, PERSON, { id, assignee: OTHER_AGENT });
    expect((await board.refuse(ticketApprove, AGENT, { id })).code).toBe('APPROVE_SELF');
  });

  it('sends work back with a note, and the holder keeps it', async () => {
    const board = testBoard();
    const id = await inReview(board);
    await board.run(ticketRequestChanges, PERSON, { id, note: 'Links need a single use.' });
    expect(await board.ticket(id)).toMatchObject({ status: 'in_progress', assignee: AGENT });
  });

  it('rejects to todo with nobody on it', async () => {
    const board = testBoard();
    const id = await inReview(board);
    await board.run(ticketReject, PERSON, { id, note: 'We are not doing magic links.' });
    const ticket = await board.ticket(id);
    expect(ticket.status).toBe('todo');
    expect(ticket.assignee).toBeUndefined();
    const fresh = await board.create('Fresh');
    expect((await board.refuse(ticketReject, PERSON, { id: fresh, note: 'No.' })).code).toBe(
      'APPROVE_STATUS',
    );
  });
});

describe('ticket.move', () => {
  it('lets a person make any move, taking work they start', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in');
    await board.run(ticketMove, OTHER_PERSON, { id, to: 'in_progress' });
    expect(await board.ticket(id)).toMatchObject({ status: 'in_progress', assignee: OTHER_PERSON });
    await board.run(ticketMove, PERSON, { id, to: 'done' });
    expect((await board.ticket(id)).status).toBe('done');
    await board.run(ticketMove, PERSON, { id, to: 'backlog' });
    expect((await board.ticket(id)).completed).toBeUndefined();
  });

  it('approves when a person moves work from review to done', async () => {
    const board = testBoard();
    const id = await inReview(board);
    const { events } = await board.run(ticketMove, PERSON, { id, to: 'done' });
    expect(events.map((event) => event.kind)).toEqual(['approved']);
  });

  it('warns a person who blocks without a question', async () => {
    const board = testBoard();
    const id = await started(board, PERSON);
    const { warnings } = await board.run(ticketMove, PERSON, { id, to: 'blocked' });
    expect(warnings[0]).toContain('without a question');
  });

  it('holds agents to the move table', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in', { status: 'backlog' });
    await board.run(ticketMove, AGENT, { id, to: 'todo' });
    await board.run(ticketMove, AGENT, { id, to: 'in_progress' });
    expect(await board.ticket(id)).toMatchObject({ status: 'in_progress', assignee: AGENT });

    const review = await board.refuse(ticketMove, AGENT, { id, to: 'in_review' });
    expect(review.code).toBe('MOVE_NOT_ALLOWED');
    expect(review.message).toContain('clara complete');
    expect((await board.refuse(ticketMove, AGENT, { id, to: 'blocked' })).message).toContain(
      'clara block',
    );
    expect((await board.refuse(ticketMove, AGENT, { id, to: 'done' })).code).toBe(
      'MOVE_NOT_ALLOWED',
    );
    expect((await board.refuse(ticketMove, OTHER_AGENT, { id, to: 'todo' })).code).toBe(
      'NOT_HOLDER',
    );

    await board.run(ticketMove, AGENT, { id, to: 'todo' });
    expect((await board.ticket(id)).assignee).toBeUndefined();
    expect((await board.events()).at(-1)?.kind).toBe('released');
  });

  it('does nothing when the ticket is already there', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in');
    expect((await board.run(ticketMove, AGENT, { id, to: 'todo' })).changed).toBe(false);
  });

  it('closes an epic when its last ticket is done, and reopens it when one reopens', async () => {
    const board = testBoard();
    const epic = await board.create('Sign-in', { type: 'epic' });
    const child = await board.create('Email links', { epic });
    await board.run(ticketClaim, AGENT, { id: child });
    expect((await board.ticket(epic)).status).toBe('todo');
    await board.run(ticketComplete, AGENT, { id: child, summary: 'Done.' });
    const { events } = await board.run(ticketApprove, PERSON, { id: child });
    expect(events.map((event) => [event.kind, event.ticket, event.actor])).toEqual([
      ['approved', child, PERSON],
      ['moved', epic, 'system'],
    ]);
    expect((await board.ticket(epic)).status).toBe('done');
    await board.run(ticketMove, PERSON, { id: child, to: 'in_progress' });
    expect((await board.ticket(epic)).status).toBe('in_progress');
    await board.run(ticketUpdate, PERSON, { id: child, epic: null });
    expect((await board.ticket(epic)).status).toBe('in_progress');
  });
});
