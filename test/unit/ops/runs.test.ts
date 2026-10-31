/** What the board keeps of a run: one event when it starts and one when it ends (D-103). */
import { describe, expect, it } from 'vitest';
import { runFinish, runStart } from '../../../library/ops/runs.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

const RUN = '01J9ZK3V0QF3M7S9W2X4Y6Z8A1';

describe('run.start', () => {
  it('records the run, the agent, its adapter and branch, and a model when there is one', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    const branch = `clara/${id}-add-email-sign-in`;
    await board.run(runStart, PERSON, { id, run: RUN, agent: 'claude', adapter: 'claude', branch });
    await board.run(runStart, PERSON, {
      id,
      run: RUN,
      agent: 'claude',
      adapter: 'claude',
      model: 'opus',
      branch,
      resumes: true,
    });
    const [first, second] = (await board.events()).filter((event) => event.kind === 'run_started');
    expect(first?.ticket).toBe(id);
    expect(first?.actor).toBe(PERSON);
    expect(first?.data).toEqual({ run: RUN, agent: 'agent:claude', adapter: 'claude', branch });
    expect(second?.data).toEqual({
      run: RUN,
      agent: 'agent:claude',
      adapter: 'claude',
      model: 'opus',
      branch,
      resumes: true,
    });
    // The ticket itself is left as it was.
    expect((await board.ticket(id)).status).toBe('todo');
  });

  it('refuses a run id that is not one, and a ticket that does not exist', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    const input = { id, run: 'r_1', agent: 'claude', adapter: 'claude', branch: 'clara/x' };
    expect((await board.refuse(runStart, PERSON, input)).code).toBe('INVALID_INPUT');
    const missing = { ...input, id: 'GEN-99', run: RUN };
    expect((await board.refuse(runStart, PERSON, missing)).code).toBe('NOT_FOUND');
  });
});

describe('run.finish', () => {
  it('records the outcome, duration, spend and attempts, with secrets hidden in the reason', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    const token = `ghp_${'b'.repeat(36)}`;
    await board.run(runFinish, AGENT, {
      id,
      run: RUN,
      agent: 'claude',
      outcome: 'blocked',
      duration_s: 312,
      cost_usd: 0.123456,
      attempts: 3,
      reason: `The checks failed on every attempt: login with ${token} refused.`,
    });
    const [event] = (await board.events()).filter((each) => each.kind === 'run_finished');
    expect(event?.data).toEqual({
      run: RUN,
      agent: 'agent:claude',
      outcome: 'blocked',
      duration_s: 312,
      cost_usd: 0.1235,
      attempts: 3,
      reason: 'The checks failed on every attempt: login with [hidden] refused.',
    });
  });

  it('leaves the reason out when there is none, and refuses an outcome Clara does not know', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    const input = { id, run: RUN, agent: 'claude', duration_s: 5, cost_usd: 0, attempts: 1 };
    await board.run(runFinish, PERSON, { ...input, outcome: 'review' });
    const [event] = (await board.events()).filter((each) => each.kind === 'run_finished');
    expect(event?.data).not.toHaveProperty('reason');
    expect((await board.refuse(runFinish, PERSON, { ...input, outcome: 'done' })).code).toBe(
      'INVALID_INPUT',
    );
  });
});
