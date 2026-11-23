/**
 * The approval bridge (D8, D-107): an agent in a guarded run asks to use a tool its rules do
 * not allow, a person answers, and the agent does as told. Questions live with the runs on the
 * machine running them; the board never changes.
 */
import { describe, expect, it } from 'vitest';
import { askStore } from '../../../library/conductor/asks.js';
import { runStore } from '../../../library/conductor/runs.js';
import {
  ASK_INPUT_CHARS,
  ASK_MINUTES,
  type Ask,
  MAX_WAITING_ASKS,
} from '../../../library/model/ask.js';
import { liveKey, type RunRecord } from '../../../library/model/run.js';
import {
  ASK_POLL_MS,
  answerMessage,
  NO_ANSWER,
  RUN_ENDED,
  runAnswer,
  runAsk,
} from '../../../library/ops/asks.js';
import { ticketClaim } from '../../../library/ops/workflow.js';
import {
  AGENT,
  OTHER_AGENT,
  OTHER_PERSON,
  PERSON,
  type TestBoard,
  testBoard,
} from '../../helpers/board.js';

const RUN = '01J9ZK3V0QF3M7S9W2X4Y6Z8A0';
const OTHER_RUN = '01J9ZK3V0QF3M7S9W2X4Y6Z8B0';
const CURL = {
  command: 'curl -s https://example.com/schema.json',
  description: 'Fetch the schema',
};

function record(ticket: string, change: Partial<RunRecord> = {}): RunRecord {
  return {
    v: 1,
    id: RUN,
    purpose: 'work',
    ticket,
    agent: 'claude',
    adapter: 'claude',
    model: null,
    permissions: 'guarded',
    by: PERSON,
    branch: `clara/${ticket}-store-the-sign-in-tokens`,
    base: 'main',
    worktree: '/home/dev/.clara-pm/worktrees/app-0123456789/APP-1',
    session: null,
    state: 'running',
    outcome: null,
    reason: null,
    started: '2026-11-18T09:00:00Z',
    ended: null,
    host: 'laptop',
    conductor_pid: 4242,
    agent_pid: 4243,
    attempts: [],
    usage: { cost_usd: 0, input_tokens: 0, output_tokens: 0, turns: 0 },
    session_cost_usd: 0,
    limits: { max_minutes: 45, max_turns: 60, max_budget_usd: 5 },
    events: 0,
    ...change,
  };
}

interface Bridge {
  board: TestBoard;
  ticket: string;
  /** Called each time the waiting agent sleeps, after the clock moved on. */
  onSleep?: (n: number) => Promise<void>;
  sleeps: number;
}

/** A board with APP-1 and a guarded run of agent:claude going on it. */
async function bridge(change: Partial<RunRecord> = {}): Promise<Bridge> {
  const board = testBoard();
  const ticket = await board.create('Store the sign-in tokens');
  await runStore(board.local).save(record(ticket, change));
  await board.local.set(liveKey(ticket), JSON.stringify({ run: RUN, host: 'laptop', pid: 4242 }));
  const b: Bridge = { board, ticket, sleeps: 0 };
  board.session.sleep = async (ms) => {
    board.env.advance(ms);
    b.sleeps += 1;
    await b.onSleep?.(b.sleeps);
  };
  return b;
}

const ask = (b: Bridge, input: Record<string, unknown> = {}) =>
  b.board.run(runAsk, AGENT, {
    run: RUN,
    tool_name: 'Bash',
    input: CURL,
    tool_use_id: 'toolu_01',
    ...input,
  });

describe('run.ask', () => {
  it('waits for a person, and lets the agent go ahead when they allow it', async () => {
    const b = await bridge();
    const events = (await b.board.events()).length;
    let seen: Ask[] = [];
    b.onSleep = async (n) => {
      if (n !== 3) return;
      seen = await askStore(b.board.local).waiting(RUN);
      await b.board.run(runAnswer, PERSON, { id: b.ticket, allow: true });
    };
    const { value } = await ask(b);
    expect(value).toMatchObject({ allow: true, message: 'sherwin allowed it.' });
    expect(value.ask?.answer).toMatchObject({ allow: true, by: PERSON, note: null });
    // While it waited, the question was there for a person to read.
    expect(seen).toEqual([
      expect.objectContaining({
        run: RUN,
        ticket: b.ticket,
        agent: AGENT,
        tool: 'Bash',
        input: JSON.stringify(CURL),
        answer: null,
      }),
    ]);
    // It looked once a second, and the board did not change.
    expect(b.board.sleeps).toEqual([]);
    expect(b.sleeps).toBe(3);
    expect((await b.board.events()).length).toBe(events);
  });

  it('tells the agent it was denied, and what the person said', async () => {
    const b = await bridge();
    b.onSleep = async () => {
      await b.board.run(runAnswer, OTHER_PERSON, {
        id: b.ticket,
        allow: false,
        note: 'Use the schema in vendor/ instead.',
      });
    };
    const { value } = await ask(b);
    expect(value.allow).toBe(false);
    expect(value.message).toBe('bharat denied it. They said: Use the schema in vendor/ instead.');
  });

  it(`denies it when no one answers in ${ASK_MINUTES} minutes, and says what to do instead`, async () => {
    const b = await bridge();
    const { value } = await ask(b);
    expect(value.allow).toBe(false);
    expect(value.message).toBe(
      `${NO_ANSWER} Do the work another way, or block the ticket with \`clara block\` and say what you need.`,
    );
    expect(value.ask?.answer).toMatchObject({ allow: false, by: 'system', note: NO_ANSWER });
    // It waited the whole time, looking every second, and gave up at the first look after it.
    // The test clock moves a second at each sleep and a second at each reading.
    const waited = Date.parse(value.ask?.answer?.at ?? '') - Date.parse(value.ask?.asked ?? '');
    expect(waited).toBeGreaterThanOrEqual(ASK_MINUTES * 60_000);
    expect(waited).toBeLessThanOrEqual(ASK_MINUTES * 60_000 + 2 * ASK_POLL_MS);
    expect(b.sleeps).toBeGreaterThan(100);
    expect(await askStore(b.board.local).waiting(RUN)).toEqual([]);
  });

  it('stops waiting when the run ends', async () => {
    const b = await bridge();
    b.onSleep = async () => {
      await runStore(b.board.local).save(
        record(b.ticket, { state: 'finished', outcome: 'stopped' }),
      );
    };
    const { value } = await ask(b);
    expect(value).toMatchObject({
      allow: false,
      ask: { answer: { by: 'system', note: RUN_ENDED } },
    });
    expect(b.sleeps).toBe(1);
  });

  it('keeps the answer a person gave in the same moment the wait ran out', async () => {
    const b = await bridge();
    b.onSleep = async () => {
      // The person answers just as the run ends: the run's end comes second.
      await b.board.run(runAnswer, PERSON, { id: b.ticket, allow: true });
      await runStore(b.board.local).save(record(b.ticket, { state: 'finished' }));
    };
    const { value } = await ask(b);
    expect(value).toMatchObject({ allow: true, message: 'sherwin allowed it.' });
  });

  it('keeps secrets out of the question, and cuts a long one short', async () => {
    const b = await bridge();
    b.onSleep = async () => {
      await b.board.run(runAnswer, PERSON, { id: b.ticket, allow: false });
    };
    const token = `ghp_${'a'.repeat(36)}`;
    const secret = await ask(b, {
      input: { command: `curl -H "Authorization: token ${token}" https://api.github.com` },
    });
    expect(secret.value.ask?.input).not.toContain(token);
    expect(secret.value.ask?.input).toContain('[hidden]');

    const long = await ask(b, { tool_name: 'Write', input: { content: 'x'.repeat(10_000) } });
    expect(long.value.ask?.input).toHaveLength(ASK_INPUT_CHARS + 1);
    expect(long.value.ask?.input.endsWith('…')).toBe(true);
  });

  it(`denies a question at once when ${MAX_WAITING_ASKS} are waiting, and in a read-only run`, async () => {
    const b = await bridge();
    const asks = askStore(b.board.local);
    for (const id of [
      '01J9ZK3V0QF3M7S9W2X4Y6Z8C1',
      '01J9ZK3V0QF3M7S9W2X4Y6Z8C2',
      '01J9ZK3V0QF3M7S9W2X4Y6Z8C3',
    ]) {
      await asks.add({
        v: 1,
        id,
        run: RUN,
        ticket: b.ticket,
        agent: AGENT,
        tool: 'Bash',
        input: '{}',
        asked: '2026-11-18T09:01:00Z',
        answer: null,
      });
    }
    const full = await ask(b);
    expect(full.value).toEqual({
      allow: false,
      message: `This run has ${MAX_WAITING_ASKS} questions waiting already, so this one is denied. Do the work another way, or block the ticket with \`clara block\` and say what you need.`,
      ask: null,
    });
    expect(b.sleeps).toBe(0);

    const review = await bridge({ purpose: 'review', permissions: 'read-only' });
    const denied = await ask(review);
    expect(denied.value).toEqual({
      allow: false,
      message: 'A read-only run changes nothing, so it asks for nothing. Do without it.',
      ask: null,
    });
    expect(await askStore(review.board.local).list(RUN)).toEqual([]);
  });

  it('answers only the agent of a run going on this machine', async () => {
    const b = await bridge();
    expect((await b.board.refuse(runAsk, AGENT, { run: OTHER_RUN, tool_name: 'Bash' })).code).toBe(
      'NO_RUN',
    );
    const other = await b.board.refuse(runAsk, OTHER_AGENT, { run: RUN, tool_name: 'Bash' });
    expect(other.code).toBe('NOT_HOLDER');
    expect(other.message).toBe(`Run ${RUN} is agent:claude's, not agent:codex's.`);
    expect((await b.board.refuse(runAsk, PERSON, { run: RUN, tool_name: 'Bash' })).code).toBe(
      'AGENT_ONLY',
    );

    const ended = await bridge({ state: 'finished' });
    expect((await ended.board.refuse(runAsk, AGENT, { run: RUN, tool_name: 'Bash' })).code).toBe(
      'NO_RUN',
    );

    const away = await bridge();
    away.board.session.local = undefined;
    expect((await away.board.refuse(runAsk, AGENT, { run: RUN, tool_name: 'Bash' })).code).toBe(
      'NO_RUN',
    );
  });

  it('lets go of fields it does not know, which a newer agent CLI may send', async () => {
    const b = await bridge();
    b.onSleep = async () => {
      await b.board.run(runAnswer, PERSON, { id: b.ticket, allow: true });
    };
    const { value } = await ask(b, { permission_suggestions: [{ type: 'addRules' }] });
    expect(value.allow).toBe(true);
  });
});

describe('run.answer', () => {
  /** Two questions waiting on the run, the second asked a minute after the first. */
  async function waiting(): Promise<Bridge & { first: Ask; second: Ask }> {
    const b = await bridge();
    const asks = askStore(b.board.local);
    const base = {
      v: 1 as const,
      run: RUN,
      ticket: b.ticket,
      agent: AGENT,
      tool: 'Bash',
      answer: null,
    };
    const first: Ask = {
      ...base,
      id: '01J9ZK3V0QF3M7S9W2X4Y6Z8C1',
      input: '{"command":"npm install left-pad"}',
      asked: '2026-11-18T09:01:00Z',
    };
    const second: Ask = {
      ...base,
      id: '01J9ZK3V0QF3M7S9W2X4Y6Z8C2',
      input: '{"command":"curl -s https://example.com"}',
      asked: '2026-11-18T09:02:00Z',
    };
    await asks.add(second);
    await asks.add(first);
    return { ...b, first, second };
  }

  it('answers the oldest question waiting, or the one named, once', async () => {
    const b = await waiting();
    const id = b.ticket.toLowerCase();
    const named = await b.board.run(runAnswer, PERSON, { id, allow: false, ask: b.second.id });
    expect(named.value).toEqual({
      ask: {
        ...b.second,
        answer: { allow: false, by: PERSON, at: expect.any(String), note: null },
      },
      waiting: 1,
    });
    expect(named.changed).toBe(false);

    const oldest = await b.board.run(runAnswer, PERSON, {
      id,
      allow: true,
      note: 'Pin the version.',
    });
    expect(oldest.value.ask).toMatchObject({
      id: b.first.id,
      answer: { allow: true, by: PERSON, note: 'Pin the version.' },
    });
    expect(oldest.value.waiting).toBe(0);

    // Nothing is left, and an answered question cannot be answered again.
    const none = await b.board.refuse(runAnswer, PERSON, { id, allow: true });
    expect(none.code).toBe('NO_ASK');
    expect(none.message).toBe(`No question from a run on ${b.ticket} is waiting for an answer.`);
    expect(none.hint).toContain('clara runs');
    const again = await b.board.refuse(runAnswer, OTHER_PERSON, {
      id,
      allow: true,
      ask: b.first.id,
    });
    expect(again.message).toBe(
      `No question ${b.first.id} from a run on ${b.ticket} is waiting for an answer.`,
    );
  });

  it('is never answered by the agent that asked, and another agent may answer (D-157)', async () => {
    const b = await waiting();
    const own = await b.board.refuse(runAnswer, AGENT, { id: b.ticket, allow: true });
    expect(own.code).toBe('PERSON_ONLY');
    const { value } = await b.board.run(runAnswer, OTHER_AGENT, { id: b.ticket, allow: false });
    expect(value.ask.answer?.by).toBe(OTHER_AGENT);
  });

  it('is never answered by an agent working in a run Clara started (D-157)', async () => {
    const b = await waiting();
    b.board.session.run = RUN;
    const inRun = await b.board.refuse(runAnswer, OTHER_AGENT, { id: b.ticket, allow: true });
    expect(inRun.code).toBe('PERSON_ONLY');
    expect(inRun.message).toContain('working in a run Clara started');
    const { value } = await b.board.run(runAnswer, PERSON, { id: b.ticket, allow: false });
    expect(value.ask.answer?.by).toBe(PERSON);
  });

  it('is never answered by the agent holding the ticket', async () => {
    const b = await waiting();
    await b.board.run(ticketClaim, OTHER_AGENT, { id: b.ticket });
    const held = await b.board.refuse(runAnswer, OTHER_AGENT, { id: b.ticket, allow: true });
    expect(held.code).toBe('PERSON_ONLY');
  });

  it('is about a ticket on the board with a run on this machine', async () => {
    const b = await waiting();
    expect(
      (await b.board.refuse(runAnswer, PERSON, { id: b.ticket.replace(/\d+$/, '99'), allow: true }))
        .code,
    ).toBe('NOT_FOUND');
    await b.board.local.set(liveKey(b.ticket), null);
    expect((await b.board.refuse(runAnswer, PERSON, { id: b.ticket, allow: true })).code).toBe(
      'NO_ASK',
    );
    b.board.session.local = undefined;
    expect((await b.board.refuse(runAnswer, PERSON, { id: b.ticket, allow: true })).code).toBe(
      'NO_RUN',
    );
  });
});

describe('the answer the agent reads', () => {
  it('names who answered, and what they said', () => {
    const at = '2026-11-18T09:03:00Z';
    expect(answerMessage({ allow: true, by: PERSON, at, note: null })).toBe('sherwin allowed it.');
    expect(answerMessage({ allow: false, by: PERSON, at, note: 'Not on main.' })).toBe(
      'sherwin denied it. They said: Not on main.',
    );
    expect(answerMessage({ allow: false, by: 'system', at, note: RUN_ENDED })).toBe(
      `${RUN_ENDED} Do the work another way, or block the ticket with \`clara block\` and say what you need.`,
    );
  });
});
