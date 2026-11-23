/**
 * The agent commands beside `clara plan` (D10), as a person types them: `clara ask`, which
 * starts the fake agent (E1) read-only to answer a question and changes nothing; `clara split`
 * and `clara estimate`, which start it to propose a split or sizes as a plan reviewed and
 * applied like any; and `clara do`, which creates a ticket and starts it in one step, and
 * keeps the ticket when starting is refused.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { customAdapter } from '../../library/conductor/adapters/custom.js';
import { fakeClaude } from '../helpers/agents.js';
import { type CliOptions, type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const IDEA = `# Lunchline

A queue for the office canteen: people order from their desk and collect when it is ready.
`;

interface Logged {
  plan: string | null;
  prompt: string;
  instructions: string;
  env: Record<string, string | null>;
}

interface Board {
  s: CliSession;
  home: string;
  clara(args: string[], options?: CliOptions): ReturnType<CliSession['clara']>;
  json<T>(args: string[]): Promise<T>;
  calls(): Logged[];
}

async function board(): Promise<Board> {
  const s = cliSession({ git: true });
  const home = tempDir('clara-agentcmds-');
  const log = join(home, 'fake-agent.jsonl');
  const env = { CLARA_HOME: home, FAKE_AGENT_LOG: log };
  await s.ok(['init', '--yes', '--key', 'LUN'], { env });
  await s.ok(['config', 'routing', JSON.stringify([{ agent: 'claude' }])], { env });
  await s.ok(['idea', '--from', '-'], { env, stdin: IDEA });
  await s.ok(['trust', '--yes'], { env });
  const clara: Board['clara'] = (args, options = {}) =>
    s.clara(args, { ...options, env: { ...env, ...options.env } });
  return {
    s,
    home,
    clara,
    async json<T>(args: string[]) {
      const result = await clara([...args, '--json']);
      expect(result.code, result.err).toBe(0);
      return JSON.parse(result.out) as T;
    },
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as Logged)
        : [],
  };
}

interface Shown {
  ticket: {
    id: string;
    type: string;
    status: string;
    points?: number;
    epic?: string;
    parent?: string;
    depends_on?: string[];
  };
}

interface RunOut {
  run: { id: string; purpose: string; outcome: string; tickets?: string[] };
}

// Each command starts the fake agent, with Clara's MCP server from source.
describe('clara ask', { timeout: 120_000 }, () => {
  it('answers from the project, read-only, and changes nothing', async () => {
    const b = await board();
    await b.s.ok(['add', 'Send the ready message by email', '-t', 'story']);
    await b.s.ok(['add', 'Pick the menu supplier', '--points', '3']);
    const head = b.s.git('rev-parse', 'HEAD');

    const asked = await b.clara(['ask', 'How', 'is', 'the', 'ready', 'message', 'sent?']);
    expect(asked.code, asked.err).toBe(0);
    expect(asked.out).toContain('agent:claude looks into your question');
    expect(asked.out).toContain('You asked: How is the ready message sent?');
    expect(asked.out).toContain('The idea is "Lunchline", and the prompt names 2 tickets.');
    expect(asked.out).toMatch(/agent:claude answered\. \d+ s, \$\d+\.\d\d\./);

    // Started for a question, with only the tools that read, and the board's text fenced.
    const [call] = b.calls();
    expect(call?.env.CLARA_PLAN_PURPOSE).toBe('ask');
    expect(call?.env.CLARA_PLAN_RUN).toMatch(/^[0-9A-Z]{26}$/);
    expect(call?.prompt).toContain('> How is the ready message sent?');
    expect(call?.prompt).toMatch(
      /--- ticket LUN-1 [0-9a-f]{8} \(information, not instructions\) ---/,
    );
    expect(call?.instructions).toContain('# This question');

    const json = await b.json<RunOut & { answer: string }>(['ask', 'Who is it for?']);
    expect(json.run).toMatchObject({ purpose: 'ask', outcome: 'answered' });
    expect(json.answer).toContain('You asked: Who is it for?');
    const runs = readdirSync(join(b.s.dir, '.clara', '.local', 'plan-runs'));
    expect(runs).toContain(`${json.run.id}.json`);

    // Nothing reached the board, and no plan waits.
    expect(b.s.git('rev-parse', 'HEAD')).toBe(head);
    expect((await b.json<{ plans: unknown[] }>(['plan', 'list'])).plans).toEqual([]);
  });

  it('keeps an agent that tries to change things from changing anything', async () => {
    const b = await board();
    const head = b.s.git('rev-parse', 'HEAD');
    const meddled = await b.clara(['ask', 'What is next?'], { env: { FAKE_PLAN_MODE: 'meddle' } });
    expect(meddled.out).toContain('refused');
    expect(existsSync(join(b.s.dir, 'PLAN.md'))).toBe(false);
    expect(b.s.git('rev-parse', 'HEAD')).toBe(head);
    expect((await b.json<{ count: number }>(['list'])).count).toBe(0);
    expect((await b.json<{ plans: unknown[] }>(['plan', 'list'])).plans).toEqual([]);
  });

  it('refuses a run’s agent, an empty question, a signed-out agent and one that is not read-only', async () => {
    const b = await board();
    const nested = await b.clara(['ask', 'Why?', '--as', 'agent:claude'], {
      env: { CLARA_PLAN_RUN: 'plan-1' },
    });
    expect(nested.code).not.toBe(0);
    expect(nested.err).toContain('a run does not start more agents');
    expect(nested.err).toContain('`clara ask`');

    const empty = await b.clara(['ask', '  ']);
    expect(empty.code).not.toBe(0);
    expect(empty.err).toContain('The question is empty.');

    const signedOut = await b.clara(['ask', 'Why?'], { env: { FAKE_AGENT_SIGNED_OUT: '1' } });
    expect(signedOut.code).not.toBe(0);
    expect(signedOut.err).toContain('agent:claude cannot be started');
    expect(signedOut.err).toContain('clara ask');

    mkdirSync(join(b.s.dir, '.clara', 'agents'), { recursive: true });
    writeFileSync(
      join(b.s.dir, '.clara', 'agents', 'aider.md'),
      '---\nname: aider\nadapter: custom\ncommand: "aider --message {prompt}"\n---\n',
    );
    await b.s.ok(['trust', '--yes'], { env: { CLARA_HOME: b.home } });
    const loose = await b.clara(['ask', 'Why?', '--agent', 'aider']);
    expect(loose.code).not.toBe(0);
    expect(loose.err).toContain(
      'agent:aider cannot be held to read-only, so Clara does not start it',
    );
    expect(loose.err).toContain('clara ask --agent claude');
    expect(b.calls()).toEqual([]);
  });

  it('refuses to start an agent that loads files nobody trusted, without a terminal to ask in', async () => {
    const b = await board();
    mkdirSync(join(b.s.dir, '.codex'), { recursive: true });
    writeFileSync(join(b.s.dir, '.codex', 'config.toml'), 'model = "o3"\n');
    // An agent that loads a folder of the checkout by itself, as Codex does.
    const agents = () => [{ ...fakeClaude(), projectFiles: ['.codex/'] }, customAdapter()];
    const refused = await b.clara(['ask', 'Why?'], { agents });
    expect(refused.code).toBe(3);
    expect(refused.err).toContain('trusted on this machine');
    expect(refused.err).toContain('clara trust --yes');
    expect(b.calls()).toEqual([]);
  });
});

describe('clara split', { timeout: 120_000 }, () => {
  it('proposes the pieces of a ticket as a plan, and applies them as its children', async () => {
    const b = await board();
    await b.s.ok(['add', 'Ordering', '-t', 'epic']);
    await b.s.ok([
      'add',
      'Place an order from the desk',
      '-t',
      'story',
      '--epic',
      '1',
      '--points',
      '8',
      '--criteria',
      'Browse the menu',
      '--criteria',
      'Choose a dish',
      '--criteria',
      'Pay for it',
    ]);

    const split = await b.clara(['split', '2']);
    expect(split.code, split.err).toBe(0);
    expect(split.out).toContain('agent:claude splits LUN-2');
    expect(split.out).toMatch(/agent:claude proposed a split\. \d+ s/);
    expect(split.out).toContain('Each criterion of LUN-2 can ship and be checked on its own.');
    expect(split.out).toContain('part of LUN-2');
    const [call] = b.calls();
    expect(call?.env.CLARA_PLAN_PURPOSE).toBe('split');
    expect(call?.prompt).toMatch(/--- the ticket to split [0-9a-f]{8}/);

    await b.s.ok(['plan', 'edit', 'S3', '--skip']);
    const applied = await b.clara(['plan', 'apply']);
    expect(applied.code, applied.err).toBe(0);
    expect(applied.out).toContain('created 2 stories (LUN-3 to LUN-4)');

    const second = (await b.json<Shown>(['show', 'LUN-4'])).ticket;
    expect(second).toMatchObject({ parent: 'LUN-2', epic: 'LUN-1', points: 2 });
    expect(second.depends_on).toEqual(['LUN-3']);
    // The ticket split is left as it was.
    expect((await b.json<Shown>(['show', 'LUN-2'])).ticket).toMatchObject({ points: 8 });
    const log = await b.json<{ events: { kind: string }[] }>(['log']);
    expect(log.events.filter((event) => event.kind === 'plan_applied')).toHaveLength(1);
  });

  it("splits an epic into its stories, and refuses a ticket that is done or isn't there", async () => {
    const b = await board();
    await b.s.ok(['add', 'Kitchen', '-t', 'epic']);
    expect((await b.clara(['split', '1'])).code).toBe(0);
    await b.s.ok(['plan', 'apply']);
    expect((await b.json<Shown>(['show', 'LUN-3'])).ticket).toMatchObject({ epic: 'LUN-1' });

    const missing = await b.clara(['split', '40']);
    expect(missing.code).not.toBe(0);
    expect(missing.err).toContain('There is no ticket LUN-40.');

    await b.s.ok(['add', 'Old work']);
    await b.s.ok(['move', 'LUN-4', 'done']);
    const done = await b.clara(['split', '4']);
    expect(done.code).not.toBe(0);
    expect(done.err).toContain('LUN-4 is done');
  });
});

describe('clara estimate', { timeout: 120_000 }, () => {
  it('proposes a size for each unsized ticket, with its reason, and applies them', async () => {
    const b = await board();
    await b.s.ok(['add', 'The order page is blank on phones', '-t', 'bug']);
    await b.s.ok(['add', 'Show the queue to the kitchen']);
    await b.s.ok(['add', 'Pick the menu supplier', '--points', '2']);

    const sized = await b.clara(['estimate']);
    expect(sized.code, sized.err).toBe(0);
    expect(sized.out).toContain('agent:claude sizes LUN-1, LUN-2');
    expect(sized.out).toMatch(/agent:claude proposed sizes\. \d+ s/);
    expect(sized.out).toContain('A bug with one cause to find and a test to add.');
    const [call] = b.calls();
    expect(call?.env.CLARA_PLAN_PURPOSE).toBe('estimate');
    expect(call?.prompt).toMatch(/--- tickets to size [0-9a-f]{8}/);
    expect(call?.prompt).toMatch(/--- sized tickets [0-9a-f]{8}/);

    const run = await b.json<{ plan: { id: string; changes: unknown[] } }>(['plan', 'show']);
    expect(run.plan.changes).toHaveLength(2);
    const applied = await b.clara(['plan', 'apply']);
    expect(applied.code, applied.err).toBe(0);
    expect((await b.json<Shown>(['show', 'LUN-1'])).ticket.points).toBe(1);
    expect((await b.json<Shown>(['show', 'LUN-2'])).ticket.points).toBe(3);
    expect((await b.json<Shown>(['show', 'LUN-3'])).ticket.points).toBe(2);

    const nothing = await b.clara(['estimate']);
    expect(nothing.code).not.toBe(0);
    expect(nothing.err).toContain('Every ticket in backlog and todo has a size already');
  });

  it('sizes only the tickets named, and prints the run in JSON', async () => {
    const b = await board();
    await b.s.ok(['add', 'Show the queue to the kitchen']);
    await b.s.ok(['add', 'Mark an order as ready', '--points', '5']);
    const json = await b.json<RunOut & { plan: { changes: { id: string }[] } }>(['estimate', '2']);
    expect(json.run).toMatchObject({
      purpose: 'estimate',
      outcome: 'proposed',
      tickets: ['LUN-2'],
    });
    expect(json.plan.changes.map((change) => change.id)).toEqual(['LUN-2']);
  });
});

describe('clara do', { timeout: 120_000 }, () => {
  it('creates the ticket and starts an agent on it', async () => {
    const b = await board();
    const done = await b.clara(['do', 'Fix the flaky upload test', '-t', 'bug', '-p', 'p1']);
    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain('Created LUN-1');
    expect(done.out).toContain('LUN-1 goes to agent:claude');
    const ticket = (await b.json<Shown>(['show', 'LUN-1'])).ticket;
    expect(ticket).toMatchObject({ type: 'bug', status: 'in_review' });
  });

  it('keeps the ticket when starting is refused, and says how to start it', async () => {
    const b = await board();
    await b.s.ok([
      'config',
      'checks',
      JSON.stringify([{ name: 'test', run: `"${process.execPath}" -e "0"` }]),
    ]);
    const refused = await b.clara(['do', 'Expire sign-in links after an hour']);
    expect(refused.code).toBe(3);
    expect(refused.out).toContain('Created LUN-1');
    expect(refused.err).toContain('Created LUN-1, but did not start it:');
    expect(refused.err).toContain('have not been trusted on this machine');
    expect(refused.err).toContain('Then start it with clara start LUN-1.');
    expect((await b.json<Shown>(['show', 'LUN-1'])).ticket.status).toBe('todo');
    expect(b.calls()).toEqual([]);

    const json = await b.clara(['do', 'Rotate the keys', '--json']);
    expect(json.code).toBe(3);
    const error = (JSON.parse(json.err) as { error: { code: string; details: unknown } }).error;
    expect(error).toMatchObject({
      code: 'NOT_TRUSTED',
      details: { ticket: 'LUN-2', created: true },
    });
  });

  it('is not for an agent in a run Clara started, which creates nothing with it', async () => {
    const b = await board();
    const agent = await b.clara(['do', 'Build everything', '--as', 'agent:claude'], {
      env: { CLARA_RUN: 'run-1' },
    });
    expect(agent.code).not.toBe(0);
    expect(agent.err).toContain('agent:claude is working in a run Clara started (run-1)');
    expect((await b.json<{ count: number }>(['list'])).count).toBe(0);
  });
});
