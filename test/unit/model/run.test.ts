/** The run record kept in `.clara/.local/runs/`: what it accepts, and what it refuses. */
import { describe, expect, it } from 'vitest';
import { parseRunRecord, type RunRecord, runKeys } from '../../../library/model/run.js';

const RUN = '01J9ZK3V0QF3M7S9W2X4Y6Z8A0';

function record(change: Partial<RunRecord> = {}): RunRecord {
  return {
    v: 1,
    id: RUN,
    purpose: 'work',
    ticket: 'CLA-12',
    agent: 'claude',
    adapter: 'claude',
    model: null,
    permissions: 'guarded',
    by: 'sherwin',
    branch: 'clara/CLA-12-store-sign-in-tokens',
    base: 'main',
    worktree: '/home/dev/.clara/worktrees/app/CLA-12',
    session: '6f1c2a1e-6b9b-4c55-9a43-0e7f3c5d2b10',
    state: 'finished',
    outcome: 'review',
    reason: 'The work passed its checks.',
    started: '2026-11-18T09:00:00Z',
    ended: '2026-11-18T09:12:30Z',
    host: 'laptop',
    conductor_pid: 4242,
    agent_pid: null,
    attempts: [
      {
        n: 1,
        why: 'start',
        started: '2026-11-18T09:00:00Z',
        ended: '2026-11-18T09:10:00Z',
        exit_code: 0,
        commit: '3f2a9c1',
        gates: [{ name: 'test', passed: false, exit_code: 1, duration_ms: 5100, tail: '1 failed' }],
        cost_usd: 0.31,
      },
      {
        n: 2,
        why: 'checks',
        started: '2026-11-18T09:10:05Z',
        ended: '2026-11-18T09:12:30Z',
        exit_code: 0,
        commit: '9b8c7d6',
        gates: [{ name: 'test', passed: true, exit_code: 0, duration_ms: 4900, tail: 'ok' }],
        cost_usd: 0.12,
      },
    ],
    usage: { cost_usd: 0.43, input_tokens: 40_100, output_tokens: 2_300, turns: 9 },
    session_cost_usd: 0.43,
    limits: { max_minutes: 45, max_turns: 60, max_budget_usd: 5 },
    events: 37,
    ...change,
  };
}

describe('run records', () => {
  it('reads back a record it wrote', () => {
    expect(parseRunRecord(JSON.stringify(record()))).toEqual(record());
    const running = record({ state: 'running', outcome: null, ended: null, reason: null });
    expect(parseRunRecord(JSON.stringify(running))).toEqual(running);
  });

  it.each([
    ['text that is not JSON', '{"v":1,'],
    ['a newer version', JSON.stringify(record({ v: 2 as 1 }))],
    ['an id that is not a ULID', JSON.stringify(record({ id: 'run-1' }))],
    ['a ticket id that is not one', JSON.stringify(record({ ticket: '../CLA-1' }))],
    ['an unknown outcome', JSON.stringify(record({ outcome: 'won' as 'review' }))],
    ['a field it does not know', JSON.stringify({ ...record(), extra: true })],
    ['a negative spend', JSON.stringify(record({ session_cost_usd: -1 }))],
  ])('refuses %s', (_, text) => {
    expect(parseRunRecord(text)).toBeUndefined();
  });

  it('keeps a run’s files side by side', () => {
    expect(runKeys(RUN)).toEqual({
      record: `runs/${RUN}.json`,
      events: `runs/${RUN}.events.jsonl`,
      log: `runs/${RUN}.log`,
      stop: `runs/${RUN}.stop`,
    });
  });
});
