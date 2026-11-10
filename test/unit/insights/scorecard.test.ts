/** Agent scorecards and the hand-ins behind them, read from a log the real operations wrote. */
import { describe, expect, it } from 'vitest';
import { scorecard } from '../../../library/insights/scorecard.js';
import { activityUndo } from '../../../library/ops/activity.js';
import { runFinish, runStart } from '../../../library/ops/runs.js';
import {
  ticketApprove,
  ticketClaim,
  ticketComplete,
  ticketReject,
  ticketRequestChanges,
} from '../../../library/ops/workflow.js';
import { AGENT, OTHER_AGENT, PERSON, testBoard } from '../../helpers/board.js';

const run = (n: number) => `01M7Q9CE0TDSHBV9061GZ2B3${String(n).padStart(2, '0')}`;

/**
 * agent:claude, on Opus, does A in one run and is approved first time. B takes a run that
 * blocks, a run that hands it in, a change asked for and a third run. agent:codex does C in
 * its own session, with no run, and it is turned down. agent:critic reviews A in a run.
 */
async function workedBoard() {
  const board = testBoard();
  board.env.set('2026-11-02T09:00:00Z');
  const a = await board.create('Split a bill evenly', { points: 3 });
  const b = await board.create('Export a month as CSV', { points: 2 });
  const c = await board.create('Remember the last currency');
  const started = async (id: string, n: number, agent: string, purpose?: 'review') => {
    await board.run(runStart, PERSON, {
      id,
      run: run(n),
      agent,
      adapter: 'claude',
      model: agent === 'critic' ? 'claude-sonnet-5-5' : 'claude-opus-5-5',
      branch: `clara/${id}-work`,
      ...(purpose && { purpose }),
    });
  };
  const finished = async (
    id: string,
    n: number,
    agent: string,
    cost: number,
    outcome = 'review',
  ) => {
    await board.run(runFinish, PERSON, {
      id,
      run: run(n),
      agent,
      outcome: outcome as 'review',
      duration_s: 600,
      cost_usd: cost,
      attempts: 1,
    });
  };

  board.env.set('2026-11-02T10:00:00Z');
  await started(a, 1, 'claude');
  await board.run(ticketClaim, AGENT, { id: a });
  board.env.set('2026-11-02T12:00:00Z');
  await board.run(ticketComplete, AGENT, { id: a, summary: 'Splits evenly, extra cents first.' });
  await finished(a, 1, 'claude', 0.5);
  await started(a, 2, 'critic', 'review');
  await finished(a, 2, 'critic', 0.05, 'commented');
  await board.run(ticketApprove, PERSON, { id: a });

  board.env.set('2026-11-03T09:00:00Z');
  await started(b, 3, 'claude');
  await board.run(ticketClaim, AGENT, { id: b });
  await finished(b, 3, 'claude', 0.2, 'blocked');
  board.env.set('2026-11-03T11:00:00Z');
  await started(b, 4, 'claude');
  await board.run(ticketComplete, AGENT, { id: b, summary: 'CSV export for one month.' });
  await finished(b, 4, 'claude', 0.3);
  await board.run(ticketRequestChanges, PERSON, { id: b, note: 'Quote fields with commas.' });
  board.env.set('2026-11-03T15:00:00Z');
  await started(b, 5, 'claude');
  await board.run(ticketComplete, AGENT, { id: b, summary: 'Fields with commas are quoted.' });
  await finished(b, 5, 'claude', 0.1);
  await board.run(ticketApprove, PERSON, { id: b });

  board.env.set('2026-11-04T09:00:00Z');
  await board.run(ticketClaim, OTHER_AGENT, { id: c });
  board.env.set('2026-11-04T10:30:00Z');
  await board.run(ticketComplete, OTHER_AGENT, { id: c, summary: 'Kept in local storage.' });
  await board.run(ticketReject, PERSON, { id: c, note: 'It belongs in the settings file.' });
  return { board, a, b, c };
}

describe('scorecard', () => {
  it('scores each agent and model from its hand-ins, verdicts and runs', async () => {
    const { board } = await workedBoard();
    const { rows } = scorecard(await board.events());
    expect(rows).toEqual([
      {
        agent: AGENT,
        model: 'claude-opus-5-5',
        handed_in: 3,
        finished: 2,
        // A was approved when first judged; B was sent back.
        judged: 2,
        first_pass: 1,
        first_pass_rate: 0.5,
        // A: two hours from the claim. B: six hours from the claim to the approved hand-in.
        avg_hours: 4,
        runs: 4,
        spend_usd: 1.1,
        // A cost 0.50 to finish and B 0.60, every run of it counted; 1.10 over 5 points.
        avg_spend_usd: 0.55,
        spend_per_point: 0.22,
      },
      {
        agent: OTHER_AGENT,
        model: null,
        handed_in: 1,
        finished: 0,
        judged: 1,
        first_pass: 0,
        first_pass_rate: 0,
        avg_hours: null,
        runs: 0,
        spend_usd: 0,
        avg_spend_usd: null,
        spend_per_point: null,
      },
      {
        agent: 'agent:critic',
        model: 'claude-sonnet-5-5',
        handed_in: 0,
        finished: 0,
        judged: 0,
        first_pass: 0,
        first_pass_rate: null,
        avg_hours: null,
        runs: 1,
        spend_usd: 0.05,
        avg_spend_usd: null,
        spend_per_point: null,
      },
    ]);
  });

  it('exports each hand-in with its verdict, for a router to learn from', async () => {
    const { board, a, b, c } = await workedBoard();
    const { hand_ins } = scorecard(await board.events());
    expect(
      hand_ins.map((handIn) => [
        handIn.ticket,
        handIn.agent,
        handIn.attempt,
        handIn.verdict,
        handIn.judged_by,
        handIn.runs,
        handIn.spend_usd,
        handIn.points,
      ]),
    ).toEqual([
      [a, AGENT, 1, 'approved', PERSON, 1, 0.5, 3],
      // The run that blocked is counted with the hand-in it led to.
      [b, AGENT, 1, 'changes_requested', PERSON, 2, 0.5, 2],
      [b, AGENT, 2, 'approved', PERSON, 1, 0.1, 2],
      [c, OTHER_AGENT, 1, 'rejected', PERSON, 0, 0, undefined],
    ]);
    expect(hand_ins[0]).toMatchObject({ model: 'claude-opus-5-5', hours: 2 });
    expect(hand_ins[3]).toMatchObject({ model: null, hours: 1.5 });
    expect(hand_ins[0]?.handed_in).toMatch(/^2026-11-02T12:00:0\dZ$/);
  });

  it('leaves the verdict out while the work waits for one', async () => {
    const board = testBoard();
    const id = await board.create('Round to the cent');
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketComplete, AGENT, { id, summary: 'Rounds half to even.' });
    const { rows, hand_ins } = scorecard(await board.events());
    expect(hand_ins).toHaveLength(1);
    expect(hand_ins[0]?.verdict).toBeUndefined();
    expect(rows[0]).toMatchObject({ handed_in: 1, judged: 0, first_pass_rate: null });
  });

  it('counts only what happened since a moment, and forgets an undone approval', async () => {
    const { board } = await workedBoard();
    const since = Date.parse('2026-11-03T00:00:00Z');
    const { rows } = scorecard(await board.events(), { since });
    expect(rows.find((row) => row.agent === AGENT)).toMatchObject({
      handed_in: 2,
      finished: 1,
      runs: 3,
      spend_usd: 0.6,
    });
    expect(rows.find((row) => row.agent === 'agent:critic')).toBeUndefined();

    await board.run(activityUndo, PERSON, {});
    const after = scorecard(await board.events());
    expect(after.hand_ins.at(-1)?.verdict).toBeUndefined();
  });

  it('scores nothing for work a person did', async () => {
    const board = testBoard();
    const id = await board.create('Round to the cent');
    await board.run(ticketClaim, PERSON, { id });
    await board.run(ticketComplete, PERSON, { id, summary: 'Done by hand.' });
    await board.run(ticketApprove, PERSON, { id });
    expect(scorecard(await board.events())).toEqual({ rows: [], hand_ins: [] });
  });
});
