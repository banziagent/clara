/**
 * `clara start` as a person types it (D4, D8): the fake agent of E1 behind the real Claude
 * Code adapter, reaching the board through `clara mcp` run from source, with the board's
 * checks as the gate. The ways a run ends are tested on the dispatcher itself
 * (dispatch.test.ts); these test what the command adds: trust asked in the terminal, the run
 * printed as it goes, Ctrl-C, the exit code and the JSON.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FakeAgentMode } from '../helpers/agents.js';
import { type CliOptions, type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const CHECK = `import { readFileSync } from 'node:fs';
const text = readFileSync('work/' + process.env.CLARA_TICKET + '.txt', 'utf8');
if (text.includes('broken')) process.exit(1);
console.log('1 passed');
`;

interface Board {
  s: CliSession;
  /** Runs `clara` with the fake agent in `mode`. */
  clara(
    args: string[],
    mode?: FakeAgentMode,
    options?: CliOptions,
  ): ReturnType<CliSession['clara']>;
  status(): Promise<string>;
}

async function board(trusted = true): Promise<Board> {
  const s = cliSession({ git: true });
  writeFileSync(join(s.dir, 'check.mjs'), CHECK);
  s.git('add', 'check.mjs');
  s.git('commit', '-q', '-m', 'the check');
  const home = tempDir('clara-start-');
  const env = { CLARA_HOME: home };
  await s.ok(['init', '--yes', '--key', 'APP'], { env });
  await s.ok(['config', 'routing', JSON.stringify([{ agent: 'claude' }])], { env });
  await s.ok(
    [
      'config',
      'checks',
      JSON.stringify([{ name: 'test', run: `"${process.execPath}" check.mjs` }]),
    ],
    { env },
  );
  await s.ok(['add', 'Store the sign-in tokens'], { env });
  if (trusted) await s.ok(['trust', '--yes'], { env });
  const clara: Board['clara'] = (args, mode = 'succeed', options = {}) =>
    s.clara(args, {
      ...options,
      env: {
        ...env,
        FAKE_AGENT_MODE: mode,
        FAKE_AGENT_LOG: join(home, 'fake-agent.jsonl'),
        ...options.env,
      },
    });
  return {
    s,
    clara,
    async status() {
      const shown = await clara(['show', 'APP-1', '--json']);
      return (JSON.parse(shown.out) as { ticket: { status: string } }).ticket.status;
    },
  };
}

// Each run starts the agent and Clara's MCP server from source, as dispatch.test.ts does.
describe('clara start', { timeout: 120_000 }, () => {
  it('prints the run as it goes and exits 0 once the ticket waits for review', async () => {
    const b = await board();
    const result = await b.clara(['start', 'APP-1']);
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
    expect(result.out).toContain('APP-1 goes to agent:claude (a routing rule chose it)');
    // Until a real run of Claude Code has gone through its adapter, the run says so (B5).
    expect(result.out).toContain(
      "Claude Code's adapter is experimental, not tested against the real CLI.",
    );
    expect(result.out).toContain('Attempt 1: starting');
    expect(result.out).toMatch(/· (Write|Edit|Bash)/);
    expect(result.out).toMatch(/Checks on [0-9a-f]{12}\n {2}✓ test/);
    expect(result.out).toMatch(/APP-1 is waiting for review, its checks passed\. 1 attempt, /);
    expect(result.out).toContain('clara approve APP-1');
    expect(await b.status()).toBe('in_review');
  });

  it("prints the reviewer's verdict after the run, and exits 0 for the work handed in", async () => {
    const b = await board();
    await b.s.ok(['config', 'review', JSON.stringify({ mode: 'agent', reviewer: 'critic' })]);
    mkdirSync(join(b.s.dir, '.clara', 'agents'), { recursive: true });
    writeFileSync(
      join(b.s.dir, '.clara', 'agents', 'critic.md'),
      '---\nname: critic\nadapter: claude-code\n---\n',
    );
    const sent = await b.clara(['start', 'APP-1'], 'succeed', {
      env: { FAKE_REVIEW_MODE: 'changes' },
    });
    expect(sent.err).toBe('');
    expect(sent.code).toBe(0);
    expect(sent.out).toContain('agent:critic reviews APP-1 (a second opinion, read-only)');
    expect(sent.out).toMatch(/APP-1 was handed in, its checks passed\. 1 attempt, /);
    expect(sent.out).toMatch(/agent:critic sent APP-1 back with changes to make\. /);
    expect(sent.out).toContain('clara start APP-1 carries on with it.');
    expect(await b.status()).toBe('in_progress');

    const approved = await b.clara(['start', 'APP-1', '--json'], 'succeed', {
      env: { FAKE_REVIEW_MODE: 'approve' },
    });
    expect(approved.code).toBe(0);
    const value = JSON.parse(approved.out) as {
      run: { outcome: string; attempts: { why: string }[] };
      ticket: { status: string };
      review: { run: { outcome: string; agent: string; purpose: string } };
    };
    expect(value.run.attempts[0]?.why).toBe('changes');
    expect(value.review.run).toMatchObject({
      outcome: 'approved',
      agent: 'critic',
      purpose: 'review',
    });
    expect(value.ticket.status).toBe('done');
  });

  it('prints the run as JSON with --json', async () => {
    const b = await board();
    const result = await b.clara(['start', 'APP-1', '--json']);
    expect(result.code).toBe(0);
    const value = JSON.parse(result.out) as {
      run: { outcome: string; agent: string; attempts: unknown[] };
      ticket: { status: string };
      via: string;
    };
    expect(value.run).toMatchObject({ outcome: 'review', agent: 'claude' });
    expect(value.run.attempts).toHaveLength(1);
    expect(value.ticket.status).toBe('in_review');
    expect(value.via).toBe('rule');
  });

  it('prints nothing with --quiet, and still exits 0 at review', async () => {
    const b = await board();
    const quiet = await b.clara(['start', 'APP-1', '--quiet']);
    expect(quiet).toMatchObject({ code: 0, out: '' });
    expect(await b.status()).toBe('in_review');
  });

  it('exits 1 on a question, and carries on the same session once it is answered', async () => {
    const b = await board();
    const blocked = await b.clara(['start', 'APP-1'], 'block');
    expect(blocked.code).toBe(1);
    expect(blocked.out).toContain('APP-1 is blocked.');
    expect(blocked.out).toContain('clara answer APP-1');
    expect(await b.status()).toBe('blocked');

    await b.s.ok(['answer', 'APP-1', 'The session store.']);
    const resumed = await b.clara(['start', 'APP-1'], 'block');
    expect(resumed.code).toBe(0);
    expect(resumed.out).toContain('It carries on the session of its last run.');
    expect(resumed.out).toContain('Attempt 1: with the answer to its question');
    expect(await b.status()).toBe('in_review');
  });

  it('asks a person to trust the commands first, and refuses without a terminal to ask in', async () => {
    const b = await board(false);
    const refused = await b.clara(['start', 'APP-1']);
    expect(refused.code).toBe(3);
    expect(refused.err).toContain('have not been trusted on this machine');
    expect(await b.status()).toBe('todo');

    b.s.answers.push('n');
    // At a terminal start opens a chat (D-158); --headless runs the agent as before.
    const declined = await b.clara(['start', 'APP-1', '--headless'], 'succeed', { tty: true });
    expect(declined.code).toBe(3);
    expect(b.s.asked).toEqual(['Trust them and run? [y/N] ']);
    expect(declined.err).toContain('check.mjs');

    b.s.answers.push('y');
    const started = await b.clara(['start', 'APP-1', '--headless'], 'succeed', { tty: true });
    expect(started.code).toBe(0);
    expect(await b.status()).toBe('in_review');
  });

  it('refuses an agent in a run Clara started: a run does not start more runs', async () => {
    const b = await board();
    const result = await b.clara(['start', 'APP-1', '--as', 'agent:claude'], 'succeed', {
      env: { CLARA_RUN: 'run-1' },
    });
    expect(result.code).toBe(3);
    expect(result.err).toContain('a run does not start more agents');
    expect(await b.status()).toBe('todo');
  });

  it('starts a run for an agent working with a person (D-157)', async () => {
    const b = await board();
    const result = await b.clara(
      ['start', 'APP-1', '--headless', '--as', 'agent:claude'],
      'succeed',
      { tty: true },
    );
    expect(result.code).toBe(0);
    expect(await b.status()).toBe('in_review');
  });

  it('stops the agent on Ctrl-C, interrupting it first, and records the run as stopped', async () => {
    const b = await board();
    const result = await b.clara(['start', 'APP-1'], 'hang', {
      until: async (printed) => {
        while (!printed().includes('Attempt 1')) await new Promise((r) => setTimeout(r, 50));
        // The agent has started; give it a moment to say something, as a person would.
        await new Promise((r) => setTimeout(r, 500));
      },
    });
    expect(result.out).toContain('Stopping the agent…');
    expect(result.out).toContain('You stopped the run. 1 attempt, ');
    expect(result.out).toContain('clara start APP-1 carries on where it stopped.');
    expect(result.code).toBe(1);
    // The ticket stays claimed by the agent, so starting it again carries on.
    expect(await b.status()).toBe('in_progress');
  });

  it('names the agent and model asked for, before routing', async () => {
    const b = await board();
    const result = await b.clara(['start', 'APP-1', '--agent', 'claude', '--model', 'fake-large']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('APP-1 goes to agent:claude (as asked) with fake-large');
  });
});
