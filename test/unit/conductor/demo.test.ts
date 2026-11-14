/**
 * Demo 1's pieces that need no process: the `demo` adapter's command and parser, and what the
 * demo's script refuses. The demo working end to end is test/integration/demo.test.ts.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentRequest } from '../../../library/conductor/adapter.js';
import { DEMO_ADAPTER, demoAdapter, demoParser } from '../../../library/conductor/adapters/demo.js';
import { parseDemoScript, workFile } from '../../../library/conductor/demo-script.js';
import { redact } from '../../../library/conductor/redact.js';

const scratch = join('/', 'clara-home', 'runs', 'r_0a1b2c');
const template = join('/', 'clara', 'templates', 'demo');

function request(change: Partial<AgentRequest> = {}): AgentRequest {
  return {
    run: '01J0000000000000000000000A',
    ticket: 'LED-2',
    cwd: join('/', 'clara-home', 'worktrees', 'ledger', 'LED-2'),
    scratch,
    prompt: 'Work on LED-2.',
    instructions: '# Working agreement',
    model: null,
    permissions: 'guarded',
    commands: ['node --test'],
    bridge: false,
    limits: { maxTurns: 60, maxBudgetUsd: 5 },
    mcp: { command: 'node', args: ['cli.js', 'mcp'], env: { CLARA_ACTOR: 'agent:atlas' } },
    session: 'f3c1e2d4-0000-4000-8000-000000000001',
    env: { CLARA_ACTOR: 'agent:atlas', CLARA_RUN: '01J0000000000000000000000A' },
    ...change,
  };
}

const adapter = demoAdapter({
  agent: { command: 'node', args: ['dist/demo-agent.js'] },
  template,
  pace: 700,
});

const parse = (lines: string[], exit: number | null, stderr = '') => {
  const read = demoParser({ cwd: '/', mask: (text) => redact(text) });
  const events = lines.flatMap((line) => read(line));
  return [...events, ...(read.end?.(exit, stderr) ?? [])];
};

describe('the demo adapter', () => {
  it('starts the scripted agent with its session, its MCP server, its script and its pace', () => {
    const spec = adapter.start(request());
    const mcpConfig = join(scratch, 'mcp.json');
    expect(spec).toEqual({
      command: 'node',
      args: [
        'dist/demo-agent.js',
        '--session',
        'f3c1e2d4-0000-4000-8000-000000000001',
        '--mcp-config',
        mcpConfig,
        '--permissions',
        'guarded',
        '--script',
        template,
        '--pace',
        '700',
      ],
      cwd: request().cwd,
      env: request().env,
      stdin: 'Work on LED-2.',
      files: [{ path: mcpConfig, content: `${JSON.stringify(request().mcp, null, 2)}\n` }],
    });
  });

  it('resumes a session by its id, and tells a reviewer it may only read', () => {
    const spec = adapter.resume(request({ permissions: 'read-only' }), 'earlier-session');
    expect(spec.args.slice(1, 3)).toEqual(['--resume', 'earlier-session']);
    expect(spec.args[spec.args.indexOf('--permissions') + 1]).toBe('read-only');
  });

  it('is always there and signed in, since it ships with Clara and calls no model', async () => {
    expect(adapter.id).toBe(DEMO_ADAPTER);
    expect(adapter.experimental).toBe(false);
    expect(await adapter.detect({})).toMatchObject({ installed: true, signedIn: true });
  });
});

describe('reading the scripted agent', () => {
  it('takes each line as one of Clara’s run events', () => {
    const lines = [
      { type: 'session', id: 's-1', model: 'scripted' },
      { type: 'text', text: 'Reading LED-2.' },
      { type: 'tool', name: 'Write', summary: 'Write src/format.js' },
      { type: 'usage', input_tokens: 0, output_tokens: 0, turns: 7, cost_usd: 0 },
      { type: 'result', ok: true, text: 'Added formatCents.' },
    ].map((event) => JSON.stringify(event));
    expect(parse(lines, 0)).toEqual([
      { type: 'session', id: 's-1', model: 'scripted' },
      { type: 'text', text: 'Reading LED-2.' },
      { type: 'tool', name: 'Write', summary: 'Write src/format.js' },
      {
        type: 'usage',
        input_tokens: 0,
        output_tokens: 0,
        turns: 7,
        cost_usd: 0,
        cumulative: false,
      },
      { type: 'result', ok: true, text: 'Added formatCents.' },
    ]);
  });

  it('keeps a failed result’s reason, and the errors and permission events it prints', () => {
    const lines = [
      { type: 'error', message: 'Clara’s MCP server ended.' },
      { type: 'permission_denied', tool: 'Bash', summary: 'git push' },
      { type: 'result', ok: false, text: 'Could not play its script.', stop: 'error' },
    ].map((event) => JSON.stringify(event));
    expect(parse(lines, 0)).toEqual([
      { type: 'error', message: 'Clara’s MCP server ended.' },
      { type: 'permission_denied', tool: 'Bash', summary: 'git push' },
      { type: 'result', ok: false, text: 'Could not play its script.', stop: 'error' },
    ]);
  });

  it('shows a line that is not an event as text, and drops blank lines', () => {
    expect(parse(['', 'not json at all', '{"type":"nonsense"}', '[1, 2]'], 0)).toEqual([
      { type: 'text', text: 'not json at all' },
      { type: 'text', text: '{"type":"nonsense"}' },
      { type: 'text', text: '[1, 2]' },
    ]);
  });

  it('refuses a session with no id, and counts nothing it cannot read as usage', () => {
    const [session, usage] = parse(
      [
        JSON.stringify({ type: 'session', id: '' }),
        JSON.stringify({ type: 'usage', input_tokens: -4, output_tokens: 'many' }),
      ],
      0,
    );
    expect(session?.type).toBe('text');
    expect(usage).toEqual({
      type: 'usage',
      input_tokens: 0,
      output_tokens: 0,
      turns: null,
      cost_usd: null,
      cumulative: false,
    });
  });

  it('masks a secret in what the agent says', () => {
    const token = `ghp_${'a'.repeat(36)}`;
    const [event] = parse([JSON.stringify({ type: 'text', text: `the token is ${token}` })], 0);
    expect(JSON.stringify(event)).not.toContain(token);
  });

  it('says how the agent stopped when it ended without a result of its own', () => {
    expect(parse([], 2, 'clara demo agent: no session s-1 to resume')).toEqual([
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: "The demo's agent stopped with exit code 2. clara demo agent: no session s-1 to resume",
      },
    ]);
    expect(parse([], 0)).toEqual([]);
  });
});

/** The smallest script the schema takes, with a change made to it. */
function script(change: (value: Record<string, unknown>) => void = () => {}): string {
  const value: Record<string, unknown> = {
    about: 'A test.',
    board: {
      key: 'LED',
      name: 'Ledger',
      lead: 'mira',
      git: { name: 'Mira Okafor', email: 'mira@ledger.example' },
      first_commit: 'Start',
      board_commit: 'Plan',
      checks: [{ name: 'test', run: 'node --test' }],
      settings: { 'review.mode': 'human' },
      sprint: { name: 'First release', goal: 'Ship it.', days: 10 },
    },
    agents: ['atlas'],
    tickets: [
      {
        id: 'LED-1',
        title: 'Format cents',
        type: 'story',
        priority: 'p2',
        assignee: 'agent:atlas',
        description: 'Show cents as dollars.',
        criteria: ['123450 shows as $1,234.50'],
        script: {
          calls: [{ steps: [{ write: 'src/format.js' }], summary: 'Added formatCents.' }],
          review: 'It does what it asks.',
        },
      },
      {
        id: 'LED-2',
        title: 'Ship it',
        type: 'chore',
        priority: 'p3',
        depends_on: ['LED-1'],
        description: 'Publish.',
      },
    ],
  };
  change(value);
  return JSON.stringify(value);
}

const tickets = (value: Record<string, unknown>) => value.tickets as Record<string, unknown>[];
const first = (value: Record<string, unknown>) => tickets(value)[0] as Record<string, unknown>;

describe('the demo’s script', () => {
  it('reads a script, filling what it leaves out', () => {
    const parsed = parseDemoScript(script());
    expect(parsed.tickets[1]).toMatchObject({ status: 'todo', labels: [], criteria: [] });
    expect(parsed.tickets[0]?.script?.calls[0]?.steps).toEqual([{ write: 'src/format.js' }]);
  });

  it.each<[string, (value: Record<string, unknown>) => void, string]>([
    [
      'ids out of order',
      (value) => {
        (tickets(value)[1] as Record<string, unknown>).id = 'LED-3';
      },
      'tickets.1.id must be LED-2',
    ],
    [
      'a dependency on a later ticket',
      (value) => {
        first(value).depends_on = ['LED-2'];
      },
      'tickets.0.depends_on LED-2 must be a ticket before LED-1',
    ],
    [
      'an agent the demo does not have',
      (value) => {
        first(value).assignee = 'agent:nobody';
      },
      'names nobody',
    ],
    [
      'a ticket for a person with a script',
      (value) => {
        first(value).assignee = 'mira';
      },
      'tickets.0.script a ticket has a script exactly when',
    ],
    [
      'a question with no answer',
      (value) => {
        (first(value).script as { calls: unknown[] }).calls = [
          { steps: [{ block: { reason: 'A decision.', question: 'Which?' } }], summary: 'Asked.' },
        ];
      },
      'tickets.0.script.answer a ticket whose agent asks a question needs the answer',
    ],
    [
      'a write outside the project',
      (value) => {
        (first(value).script as { calls: unknown[] }).calls = [
          { steps: [{ write: '../escape.js' }], summary: 'Wrote.' },
        ];
      },
      'tickets.0.script.calls.0.steps.0',
    ],
    [
      'a sprint of no days',
      (value) => {
        ((value.board as Record<string, unknown>).sprint as Record<string, unknown>).days = 0;
      },
      'board.sprint.days',
    ],
    [
      'a ticket type Clara does not have',
      (value) => {
        first(value).type = 'feature';
      },
      'tickets.0.type',
    ],
  ])('refuses %s', (_name, change, message) => {
    expect(() => parseDemoScript(script(change))).toThrow(message);
  });

  it('finds a write’s file in its ticket’s folder of work, or the one it names', () => {
    expect(workFile('LED-5', { write: 'src/allocate.js' })).toBe('work/LED-5/src/allocate.js');
    expect(workFile('LED-5', { write: 'src/allocate.js', from: 'LED-5.first' })).toBe(
      'work/LED-5.first/src/allocate.js',
    );
  });
});
