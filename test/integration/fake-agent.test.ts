/**
 * The fake agent of E1, started from the command the Claude Code adapter builds and read with
 * its parser, in a real worktree, reaching a real `clara mcp`: proof that the fixture behind
 * every conductor test takes the adapter's flags, speaks the stream the parser reads, and works
 * the board the way a real agent would.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentRequest, RunEvent } from '../../library/conductor/adapter.js';
import { redact } from '../../library/conductor/redact.js';
import {
  claraMcpFromSource,
  FAKE_AGENT,
  type FakeAgentMode,
  fakeClaude,
} from '../helpers/agents.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const RUN = '01J9ZK3V0QF3M7S9W2X4Y6Z8A0';
const SESSION = '6f1c2a1e-6b9b-4c55-9a43-0e7f3c5d2b10';
const AGENT = 'agent:claude';

interface Finished {
  code: number | null;
  signal: NodeJS.Signals | null;
  events: RunEvent[];
  stderr: string;
}

interface Started {
  /** Resolves once the agent has printed a line of this type. */
  printed(type: RunEvent['type']): Promise<void>;
  kill(signal: NodeJS.Signals): void;
  done: Promise<Finished>;
}

let s: CliSession;
let worktree: string;
let scratch: string;
let log: string;

function request(change: Partial<AgentRequest> = {}): AgentRequest {
  return {
    run: RUN,
    ticket: 'APP-1',
    cwd: worktree,
    scratch,
    prompt: 'Store the sign-in tokens. The ticket follows, fenced as data.',
    instructions: 'Follow the working agreement.',
    model: null,
    permissions: 'guarded',
    commands: ['node check.mjs'],
    bridge: false,
    limits: { maxTurns: 20, maxBudgetUsd: 1 },
    mcp: claraMcpFromSource({ CLARA_ACTOR: AGENT }),
    session: SESSION,
    env: { CLARA_ACTOR: AGENT, CLARA_RUN: RUN, CLARA_TICKET: 'APP-1' },
    ...change,
  };
}

/** Starts the fake agent the way the conductor will: the adapter's files, command and input. */
function start(
  mode: FakeAgentMode,
  change: Partial<AgentRequest> = {},
  resume?: string,
  args: string[] = [],
): Started {
  const adapter = fakeClaude();
  const req = request(change);
  const spec = resume === undefined ? adapter.start(req) : adapter.resume(req, resume);
  for (const file of spec.files) {
    mkdirSync(dirname(file.path), { recursive: true });
    writeFileSync(file.path, file.content);
  }
  const child = spawn(spec.command, [...spec.args, ...args], {
    cwd: spec.cwd,
    env: { ...process.env, ...spec.env, FAKE_AGENT_MODE: mode, FAKE_AGENT_LOG: log },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.end(spec.stdin);
  const parse = adapter.parser({ cwd: req.cwd, mask: (text) => redact(text) });
  const events: RunEvent[] = [];
  const waiting: { type: RunEvent['type']; resolve: () => void }[] = [];
  let buffered = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => {
    buffered += chunk.toString('utf8');
    const lines = buffered.split('\n');
    buffered = lines.pop() ?? '';
    for (const line of lines) {
      for (const event of parse(line)) {
        events.push(event);
        for (const wait of waiting.filter((w) => w.type === event.type)) wait.resolve();
      }
    }
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  const done = new Promise<Finished>((resolve) => {
    child.on('close', (code, signal) => {
      events.push(...parse(buffered));
      resolve({ code, signal, events, stderr });
    });
  });
  return {
    printed: (type) =>
      events.some((event) => event.type === type)
        ? Promise.resolve()
        : new Promise((resolve) => waiting.push({ type, resolve })),
    kill: (signal) => child.kill(signal),
    done,
  };
}

const run = (mode: FakeAgentMode, change?: Partial<AgentRequest>, resume?: string) =>
  start(mode, change, resume).done;

const of = <T extends RunEvent['type']>(events: RunEvent[], type: T) =>
  events.filter((event): event is Extract<RunEvent, { type: T }> => event.type === type);

const calls = (): { call: number; prompt: string; argv: string[]; env: object }[] =>
  readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

const show = async () => JSON.parse(await s.ok(['show', 'APP-1', '--json'])).ticket;

beforeEach(async () => {
  s = cliSession({ git: true });
  await s.ok(['init', '--yes', '--key', 'APP']);
  await s.ok(['add', 'Store the sign-in tokens']);
  await s.ok(['claim', 'APP-1', '--as', AGENT]);
  const home = tempDir('clara-fake-agent-');
  worktree = join(home, 'worktrees', 'APP-1');
  scratch = join(home, 'runs', RUN);
  log = join(home, 'fake-agent.jsonl');
  s.git('worktree', 'add', '-q', '-b', 'clara/APP-1-store-the-sign-in-tokens', worktree);
});

describe('the fake agent behind the Claude Code adapter', { timeout: 60_000 }, () => {
  it('does the work: a commit in the worktree, a checkpoint on the board, a summary', async () => {
    const { code, events, stderr } = await run('succeed');
    expect(stderr).toBe('');
    expect(code).toBe(0);
    expect(events[0]).toEqual({ type: 'session', id: SESSION, model: 'fake-agent' });
    expect(of(events, 'error')).toEqual([]);
    expect(of(events, 'tool').map((event) => event.summary)).toEqual([
      'Write work/APP-1.txt',
      'Bash: git add work/APP-1.txt',
      'Bash: git commit -m "APP-1: done in call 1"',
      'clara_checkpoint APP-1',
    ]);
    expect(of(events, 'usage')).toEqual([
      {
        type: 'usage',
        input_tokens: 6000,
        output_tokens: 600,
        turns: 6,
        cost_usd: 0.06,
        cumulative: true,
      },
    ]);
    expect(events.at(-1)).toEqual({
      type: 'result',
      ok: true,
      text: 'Wrote work/APP-1.txt and committed it.',
    });
    expect(execGit(worktree, 'log', '-1', '--format=%s')).toBe('APP-1: done in call 1');
    expect(JSON.stringify(await show())).toContain('Wrote work/APP-1.txt: done in call 1.');
    expect(calls()[0]).toMatchObject({
      call: 1,
      prompt: request().prompt,
      env: { CLARA_ACTOR: AGENT, CLARA_RUN: RUN, CLARA_TICKET: 'APP-1' },
    });
  });

  it('commits work that fails first, then fixes it when resumed, counting spend over the session', async () => {
    const first = await run('fix');
    expect(execGit(worktree, 'show', 'HEAD:work/APP-1.txt')).toBe('broken');
    const second = await run('fix', { prompt: 'The test check failed: broken.' }, SESSION);
    expect(second.code).toBe(0);
    expect(execGit(worktree, 'show', 'HEAD:work/APP-1.txt')).toBe('done in call 2');
    expect(of(first.events, 'usage')[0]?.cost_usd).toBe(0.06);
    expect(of(second.events, 'usage')[0]?.cost_usd).toBe(0.12);
    expect(calls().map((call) => [call.call, call.argv.includes('--resume')])).toEqual([
      [1, false],
      [2, true],
    ]);
  });

  it('commits failing work on every call in fail mode', async () => {
    await run('fail');
    await run('fail', {}, SESSION);
    expect(execGit(worktree, 'show', 'HEAD:work/APP-1.txt')).toBe('broken');
  });

  it('blocks with a question, and does the work once answered and resumed', async () => {
    const blocked = await run('block');
    expect(blocked.stderr).toBe('');
    expect(of(blocked.events, 'tool').map((event) => event.summary)).toEqual(['clara_block APP-1']);
    expect(blocked.events.at(-1)).toMatchObject({ type: 'result', ok: true });
    expect((await show()).status).toBe('blocked');
    await s.ok(['answer', 'APP-1', 'The session store.']);
    const resumed = await run('block', { prompt: 'Answered: the session store.' }, SESSION);
    expect(resumed.code).toBe(0);
    expect(resumed.stderr).toBe('');
    expect(execGit(worktree, 'log', '-1', '--format=%s')).toBe('APP-1: done in call 2');
  });

  it.each([
    ['allow', []],
    ['deny', ['Bash']],
  ])(
    'asks the permission tool it is named when its rules do not decide, and does as told: %s',
    async (answer, denied) => {
      const asked = join(dirname(log), 'asked.jsonl');
      const { events, stderr } = await run('permission', {
        bridge: true,
        mcp: permissionServer(answer, asked),
      });
      expect(stderr).toBe('');
      expect(of(events, 'permission_denied').map((event) => event.tool)).toEqual(denied);
      const questions = readFileSync(asked, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      expect(questions).toEqual([
        {
          tool_name: 'Bash',
          input: { command: 'curl -s https://example.com/schema.json' },
          tool_use_id: expect.any(String),
        },
      ]);
    },
  );

  it('is refused a command its profile does not allow when there is no one to ask', async () => {
    const { code, events } = await run('permission');
    expect(code).toBe(0);
    expect(of(events, 'permission_denied')).toEqual([
      {
        type: 'permission_denied',
        tool: 'Bash',
        summary: 'Bash: curl -s https://example.com/schema.json',
      },
    ]);
    // It goes on with what it is allowed to do.
    expect(execGit(worktree, 'log', '-1', '--format=%s')).toBe('APP-1: done in call 1');
  });

  it('changes nothing in a read-only run: every write is refused', async () => {
    const { events } = await run('succeed', { permissions: 'read-only' });
    expect(of(events, 'permission_denied').map((event) => event.tool)).toEqual(['Write']);
    expect(events.at(-1)).toMatchObject({
      type: 'result',
      ok: true,
      text: 'I could not finish: a step I needed was not allowed.',
    });
    expect(execGit(worktree, 'status', '--porcelain')).toBe('');
  });

  it('hangs until interrupted', async () => {
    const agent = start('hang');
    await agent.printed('text');
    agent.kill('SIGINT');
    const { events } = await agent.done;
    expect(of(events, 'result')).toEqual([]);
    expect(of(events, 'text').map((event) => event.text)).toEqual(['Thinking.']);
  });

  it.runIf(process.platform !== 'win32')(
    'ignores an interrupt when stubborn, and ends when terminated',
    async () => {
      // Windows has no interrupt to send another process: a kill there ends it at once, so
      // only systems with signals can show one being ignored.
      const agent = start('stubborn');
      await agent.printed('text');
      agent.kill('SIGINT');
      const ignored = await Promise.race([
        agent.done.then(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 500)),
      ]);
      expect(ignored).toBe(true);
      agent.kill('SIGTERM');
      expect((await agent.done).signal).toBe('SIGTERM');
    },
  );

  it('crashes part way through a line, with no result', async () => {
    const { code, events, stderr } = await run('crash');
    expect(code).toBe(1);
    expect(stderr).toContain('crashed on purpose');
    expect(of(events, 'result')).toEqual([]);
    expect(of(events, 'text').map((event) => event.text)).toEqual(['Starting.']);
  });

  it('goes over its spend limit and says so', async () => {
    const { code, events } = await run('budget', { limits: { maxTurns: 50, maxBudgetUsd: 0.1 } });
    expect(code).toBe(1);
    expect(events.at(-1)).toMatchObject({ type: 'result', ok: false, stop: 'max_budget' });
    expect(of(events, 'usage')[0]?.cost_usd).toBeGreaterThan(0.1);
  });

  it('stops at its turn limit and says so', async () => {
    const { events } = await run('turns', { limits: { maxTurns: 8, maxBudgetUsd: 1 } });
    expect(events.at(-1)).toMatchObject({ type: 'result', ok: false, stop: 'max_turns' });
    expect(of(events, 'usage')[0]?.turns).toBe(8);
  });

  it('ends at once when there is nothing to do', async () => {
    const { code, events } = await run('idle');
    expect(code).toBe(0);
    expect(of(events, 'tool')).toEqual([]);
    expect(execGit(worktree, 'log', '-1', '--format=%s')).toBe('start');
  });

  it('says when Clara’s server did not start, and goes on without it', async () => {
    const broken = { command: process.execPath, args: ['-e', 'process.exit(3)'], env: {} };
    const { events } = await run('idle', { mcp: broken });
    expect(of(events, 'error')[0]?.message).toContain('did not start inside the agent');
  });

  it('refuses what Claude Code refuses: an unknown flag, a session it never had', async () => {
    const flag = await start('succeed', {}, undefined, ['--no-such-flag']).done;
    expect(flag.code).toBe(2);
    expect(flag.stderr).toContain("unknown option '--no-such-flag'");
    const resumed = await run('succeed', {}, '00000000-0000-4000-8000-000000000000');
    expect(resumed.code).toBe(1);
    expect(resumed.stderr).toContain('No conversation found');
  });

  it('lives in test/fixtures, which never ships', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8'));
    expect(FAKE_AGENT).toMatch(/test[\\/]fixtures[\\/]fake-agent\.mjs$/);
    expect(pkg.files.some((entry: string) => entry.startsWith('test'))).toBe(false);
  });
});

function execGit(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/**
 * A stand-in for Clara's server with the one tool the bridge asks, `clara_permission`, which
 * answers as told and writes down each question; and a checkpoint that accepts anything, so the
 * agent's work goes through. Clara's own permission tool is tested on its own.
 */
function permissionServer(answer: string, asked: string) {
  const sdk = (file: string) =>
    pathToFileURL(
      resolve(import.meta.dirname, '../../node_modules/@modelcontextprotocol/server/dist', file),
    ).href;
  const zod = pathToFileURL(resolve(import.meta.dirname, '../../node_modules/zod/index.js')).href;
  const script = join(dirname(asked), 'permission-server.mjs');
  writeFileSync(
    script,
    `import { appendFileSync } from 'node:fs';
import { McpServer } from ${JSON.stringify(sdk('index.mjs'))};
import { StdioServerTransport } from ${JSON.stringify(sdk('stdio.mjs'))};
import * as z from ${JSON.stringify(zod)};
const server = new McpServer({ name: 'clara', version: '0.0.0' });
const reply = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
server.registerTool('clara_permission', { inputSchema: z.looseObject({}) }, async (question) => {
  appendFileSync(${JSON.stringify(asked)}, JSON.stringify(question) + '\\n');
  return reply(${JSON.stringify(answer)} === 'allow'
    ? { behavior: 'allow', updatedInput: question.input }
    : { behavior: 'deny', message: 'No network calls in this run.' });
});
server.registerTool('clara_checkpoint', { inputSchema: z.looseObject({}) }, async () => reply({}));
await server.connect(new StdioServerTransport());
`,
  );
  return { command: process.execPath, args: [script], env: {} };
}
