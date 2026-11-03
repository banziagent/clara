/**
 * `clara_permission`, the approval bridge's tool (D8, D-107), as an agent's CLI meets it: the
 * official client on a server started for a run. It answers in the JSON the CLI reads, allow
 * or deny, and never as a tool error, which the CLI would not understand.
 */
import { describe, expect, it } from 'vitest';
import { askStore } from '../../../library/conductor/asks.js';
import { runStore } from '../../../library/conductor/runs.js';
import { liveKey, type RunRecord } from '../../../library/model/run.js';
import { runAnswer } from '../../../library/ops/asks.js';
import { AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';
import { call, httpClient } from '../../helpers/mcp.js';

const RUN = '01J9ZK3V0QF3M7S9W2X4Y6Z8A0';
const OTHER_RUN = '01J9ZK3V0QF3M7S9W2X4Y6Z8B0';
const CURL = { command: 'curl -s https://example.com/schema.json' };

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

/**
 * A board with a guarded run of agent:claude going on a ticket. Each time the waiting agent
 * sleeps, `answer` may answer as a person.
 */
async function going(answer?: (board: TestBoard, ticket: string) => Promise<void>) {
  const board = testBoard();
  const ticket = await board.create('Store the sign-in tokens');
  await runStore(board.local).save(record(ticket));
  await board.local.set(liveKey(ticket), JSON.stringify({ run: RUN, host: 'laptop', pid: 4242 }));
  let answered = false;
  board.session.sleep = async (ms) => {
    board.env.advance(ms);
    if (answer !== undefined && !answered) {
      answered = true;
      await answer(board, ticket);
    }
  };
  return { board, ticket };
}

/** A server started for the run, or with `run: undefined`, for no run. */
async function connect(board: TestBoard, options: { run?: string | undefined } = { run: RUN }) {
  return httpClient({
    session: () => board.session,
    actor: AGENT,
    run: options.run,
    client: 'claude-code',
  });
}

describe('clara_permission', () => {
  it('is offered only by a server a run started', async () => {
    const { board } = await going();
    const plain = await connect(board, { run: undefined });
    const names = (await plain.client.listTools()).tools.map((tool) => tool.name);
    expect(names).not.toContain('clara_permission');
    await plain.close();

    const run = await connect(board);
    const tools = (await run.client.listTools()).tools;
    const tool = tools.find((candidate) => candidate.name === 'clara_permission');
    expect(tool?.inputSchema.required).toEqual(['tool_name']);
    // The run is the server's to say, so the model is never asked for it.
    expect(Object.keys(tool?.inputSchema.properties ?? {}).sort()).toEqual([
      'actor',
      'input',
      'tool_name',
      'tool_use_id',
    ]);
    expect(tools).toHaveLength(names.length + 1);
    await run.close();
  });

  it('allows what a person allowed, giving the input back unchanged', async () => {
    const { board } = await going((b, ticket) =>
      b.run(runAnswer, PERSON, { id: ticket, allow: true }).then(() => undefined),
    );
    const mcp = await connect(board);
    // A run the model names is ignored: the server asks for its own run.
    const answer = await call(mcp.client, 'clara_permission', {
      tool_name: 'Bash',
      input: CURL,
      tool_use_id: 'toolu_01',
      run: OTHER_RUN,
    });
    expect(answer.isError).toBe(false);
    expect(JSON.parse(answer.text)).toEqual({ behavior: 'allow', updatedInput: CURL });
    const [asked] = await askStore(board.local).list(RUN);
    expect(asked).toMatchObject({ run: RUN, agent: AGENT, tool: 'Bash' });
    expect(await askStore(board.local).list(OTHER_RUN)).toEqual([]);
    await mcp.close();
  });

  it('leaves out an input too large to give back, so the CLI keeps its own', async () => {
    const { board } = await going((b, ticket) =>
      b.run(runAnswer, PERSON, { id: ticket, allow: true }).then(() => undefined),
    );
    const mcp = await connect(board);
    const content = 'x'.repeat(50_000);
    const answer = await call(mcp.client, 'clara_permission', {
      tool_name: 'Write',
      input: { file_path: 'docs/big.md', content },
    });
    expect(JSON.parse(answer.text)).toEqual({ behavior: 'allow' });
    // What was kept of it is cut short.
    const [asked] = await askStore(board.local).list(RUN);
    expect(asked?.input.length).toBeLessThan(5000);
    await mcp.close();
  });

  it('denies what a person denied, with what they said', async () => {
    const { board } = await going((b, ticket) =>
      b
        .run(runAnswer, PERSON, { id: ticket, allow: false, note: 'Use the fixture instead.' })
        .then(() => undefined),
    );
    const mcp = await connect(board);
    const answer = await call(mcp.client, 'clara_permission', { tool_name: 'Bash', input: CURL });
    expect(answer.isError).toBe(false);
    expect(JSON.parse(answer.text)).toEqual({
      behavior: 'deny',
      message: `${PERSON} denied it. They said: Use the fixture instead.`,
    });
    await mcp.close();
  });

  it('turns a refusal into a denial the CLI can read', async () => {
    const { board, ticket } = await going();
    await runStore(board.local).save(record(ticket, { state: 'finished' }));
    const mcp = await connect(board);
    const ended = await call(mcp.client, 'clara_permission', { tool_name: 'Bash', input: CURL });
    expect(ended.isError).toBe(false);
    expect(JSON.parse(ended.text)).toEqual({
      behavior: 'deny',
      message: expect.stringMatching(/^NO_RUN: Run \w+ is not going on this machine\.\n/),
    });
    const blank = await call(mcp.client, 'clara_permission', { tool_name: ' ' });
    expect(JSON.parse(blank.text)).toMatchObject({
      behavior: 'deny',
      message: expect.stringMatching(/^INVALID_INPUT: /),
    });
    await mcp.close();
  });

  it('acts only for the agent the run is for', async () => {
    const { board } = await going();
    const mcp = await httpClient({
      session: () => board.session,
      actor: 'agent:codex',
      run: RUN,
      client: 'codex',
    });
    const answer = await call(mcp.client, 'clara_permission', { tool_name: 'Bash', input: CURL });
    expect(JSON.parse(answer.text)).toEqual({
      behavior: 'deny',
      message: expect.stringMatching(/^NOT_HOLDER: /),
    });
    expect(await askStore(board.local).list(RUN)).toEqual([]);
    await mcp.close();
  });
});
