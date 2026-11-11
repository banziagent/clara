/**
 * The Claude Code adapter: the command it builds for each profile, how it finds the CLI, and
 * what it reads from the CLI's streamed output. The streams are in `test/fixtures/claude`.
 */
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentRequest, RunEvent } from '../../../library/conductor/adapter.js';
import {
  ALWAYS_DENIED,
  CLAUDE_MODES,
  claudeAdapter,
  claudeParser,
  commandRules,
  PERMISSION_TOOL,
  permissionRules,
  READ_ONLY_CLARA_TOOLS,
} from '../../../library/conductor/adapters/claude.js';
import { refusalHook } from '../../../library/conductor/adapters/common.js';
import { type Probe, probeWithin } from '../../../library/conductor/probe.js';
import { redact } from '../../../library/conductor/redact.js';
import { readsOnly, TOOLS } from '../../../mcp/tools.js';
import { tempDir } from '../../helpers/tmp.js';

const FIXTURES = join(import.meta.dirname, '..', '..', 'fixtures', 'claude');
const cwd = join('/', 'work', 'app');
const SESSION = '6f1c2a1e-6b9b-4c55-9a43-0e7f3c5d2b10';

/** Every event the parser reads from a fixture, line by line as the conductor feeds it. */
function parse(fixture: string): RunEvent[] {
  const read = claudeParser({ cwd, mask: (text) => redact(text) });
  return readFileSync(join(FIXTURES, fixture), 'utf8')
    .split('\n')
    .flatMap((line) => read(line));
}

function request(change: Partial<AgentRequest> = {}): AgentRequest {
  const scratch = join('/', 'clara-home', 'runs', '01J0000000000000000000000A');
  return {
    run: '01J0000000000000000000000A',
    ticket: 'CLA-12',
    cwd: join('/', 'clara-home', 'worktrees', 'app', 'CLA-12'),
    scratch,
    prompt: 'Work on CLA-12.',
    instructions: '# Working agreement\n\n1. Claim before you start.\n',
    model: null,
    permissions: 'guarded',
    commands: ['npm test', 'npm ci && npm run build'],
    bridge: true,
    limits: { maxTurns: 60, maxBudgetUsd: 5 },
    mcp: {
      command: '/usr/local/bin/node',
      args: ['/opt/clara/dist/cli.js', 'mcp'],
      env: { CLARA_ACTOR: 'agent:claude', CLARA_RUN: '01J0000000000000000000000A' },
    },
    session: SESSION,
    env: {
      CLARA_ACTOR: 'agent:claude',
      CLARA_RUN: '01J0000000000000000000000A',
      CLARA_TICKET: 'CLA-12',
    },
    ...change,
  };
}

/** The value after a flag in a list of arguments. */
const flag = (args: string[], name: string) => args[args.indexOf(name) + 1];

describe('reading Claude Code’s stream', () => {
  it('reads a whole successful run', () => {
    expect(parse('success.jsonl')).toEqual([
      { type: 'session', id: SESSION, model: 'claude-opus-5-5' },
      { type: 'text', text: "I'll start by reading the session code." },
      { type: 'tool', name: 'Read', summary: 'Read library/auth/session.ts' },
      { type: 'tool', name: 'Edit', summary: 'Edit library/auth/session.ts' },
      { type: 'tool', name: 'Bash', summary: 'Bash: npm test -- auth …' },
      // A subagent's tool call is the run's; its words are not.
      { type: 'tool', name: 'Grep', summary: 'Grep refreshToken in library' },
      { type: 'tool', name: 'mcp__clara__clara_checkpoint', summary: 'clara_checkpoint CLA-12' },
      { type: 'text', text: 'Done. The session is stored and the tests pass.' },
      {
        type: 'usage',
        input_tokens: 40_100,
        output_tokens: 1900,
        turns: 6,
        cost_usd: 0.4213,
        cumulative: true,
      },
      { type: 'result', ok: true, text: 'Done. The session is stored and the tests pass.' },
    ]);
  });

  it('reports each refusal once, with the call it refused', () => {
    const events = parse('denied.jsonl');
    expect(events.filter((event) => event.type === 'permission_denied')).toEqual([
      {
        type: 'permission_denied',
        tool: 'Bash',
        summary: 'Bash: git push origin clara/CLA-12-store-sign-in-tokens',
      },
      // A refusal of a call the stream never showed is described from its input.
      { type: 'permission_denied', tool: 'WebFetch', summary: 'WebFetch https://example.com/docs' },
    ]);
    expect(events.at(-1)).toEqual({
      type: 'result',
      ok: true,
      text: "I can't push; the conductor will open the pull request.",
    });
  });

  it('says when the turn limit stopped it', () => {
    const events = parse('max-turns.jsonl');
    expect(events.slice(-2)).toEqual([
      {
        type: 'usage',
        input_tokens: 900,
        output_tokens: 300,
        turns: 3,
        cost_usd: 0.12,
        cumulative: true,
      },
      { type: 'result', ok: false, text: '', stop: 'max_turns' },
    ]);
  });

  it('says when the spend limit stopped it', () => {
    expect(parse('budget.jsonl').at(-1)).toEqual({
      type: 'result',
      ok: false,
      text: '',
      stop: 'max_budget',
    });
  });

  it('counts a success that is an error as a failure', () => {
    expect(parse('api-error.jsonl').at(-1)).toEqual({
      type: 'result',
      ok: false,
      text: 'API Error: 401 authentication failed',
      stop: 'error',
    });
  });

  it('reads output that stops part way, and says when Clara’s tools did not start', () => {
    expect(parse('broken.jsonl')).toEqual([
      { type: 'session', id: '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e', model: 'claude-opus-5-5' },
      {
        type: 'error',
        message:
          "Clara's tools did not start inside the agent (status: failed), so it cannot update the board.",
      },
    ]);
  });

  it('shows paths relative to the folder the agent says it is in, which may be a link’s target', () => {
    // On macOS the temporary folder is reached through a link: Clara names /var/…, and the
    // agent, which asks the system where it is, names /private/var/….
    const given = join('/', 'var', 'run', 'app');
    const real = join('/', 'private', 'var', 'run', 'app');
    const read = claudeParser({ cwd: given, mask: (text) => text });
    const call = (path: string) =>
      read(
        JSON.stringify({
          type: 'assistant',
          message: {
            content: [{ type: 'tool_use', id: path, name: 'Read', input: { file_path: path } }],
          },
          parent_tool_use_id: null,
        }),
      );
    expect(call(join(real, 'a.ts'))).toEqual([
      { type: 'tool', name: 'Read', summary: `Read ${join(real, 'a.ts')}` },
    ]);
    read(JSON.stringify({ type: 'system', subtype: 'init', cwd: 'relative/is/ignored' }));
    expect(call(join(given, 'b.ts'))).toEqual([
      { type: 'tool', name: 'Read', summary: 'Read b.ts' },
    ]);
    read(JSON.stringify({ type: 'system', subtype: 'init', cwd: real }));
    expect(call(join(real, 'a.ts'))).toEqual([
      { type: 'tool', name: 'Read', summary: 'Read a.ts' },
    ]);
  });

  it('passes over lines that say nothing it needs', () => {
    const read = claudeParser({ cwd, mask: (text) => text });
    for (const line of [
      '',
      '   ',
      'null',
      '[1, 2]',
      '"text"',
      '{"type":"system","subtype":"init"}',
      '{"type":"system","subtype":"init","session_id":"","mcp_servers":"none"}',
      '{"type":"assistant"}',
      '{"type":"assistant","message":{"content":"plain"}}',
      '{"type":"assistant","message":{"content":[null,{"type":"tool_use"},{"type":"image"}]}}',
      '{"type":"user","message":{"content":[]}}',
      '{not json',
    ]) {
      expect(read(line), line).toEqual([]);
    }
  });

  it('makes do with a result that leaves things out', () => {
    const read = claudeParser({ cwd, mask: (text) => text });
    expect(
      read(
        JSON.stringify({
          type: 'result',
          usage: { input_tokens: -4, output_tokens: 'many' },
          total_cost_usd: -1,
          permission_denials: [null, { tool_use_id: 'x' }, { tool_name: 'Edit' }],
        }),
      ),
    ).toEqual([
      { type: 'permission_denied', tool: 'Edit', summary: 'Edit' },
      {
        type: 'usage',
        input_tokens: 0,
        output_tokens: 0,
        turns: null,
        cost_usd: 0,
        cumulative: true,
      },
      { type: 'result', ok: false, text: '', stop: 'error' },
    ]);
  });
});

describe('the command for a run', () => {
  it('starts a guarded run with every flag the conductor relies on', () => {
    const spec = claudeAdapter().start(request());
    const scratch = request().scratch;
    expect(spec.command).toBe('claude');
    expect(spec.cwd).toBe(request().cwd);
    expect(spec.stdin).toBe('Work on CLA-12.');
    expect(spec.env).toEqual(request().env);
    expect(spec.args).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'acceptEdits',
      '--setting-sources',
      'user',
      '--settings',
      join(scratch, 'settings.json'),
      '--strict-mcp-config',
      '--mcp-config',
      join(scratch, 'mcp.json'),
      '--append-system-prompt-file',
      join(scratch, 'instructions.md'),
      '--max-turns',
      '60',
      '--max-budget-usd',
      '5',
      '--permission-prompt-tool',
      PERMISSION_TOOL,
      '--session-id',
      SESSION,
    ]);
    const files = Object.fromEntries(spec.files.map((file) => [file.path, file.content]));
    expect(JSON.parse(files[join(scratch, 'mcp.json')] as string)).toEqual({
      mcpServers: {
        clara: {
          type: 'stdio',
          command: '/usr/local/bin/node',
          args: ['/opt/clara/dist/cli.js', 'mcp'],
          env: { CLARA_ACTOR: 'agent:claude', CLARA_RUN: '01J0000000000000000000000A' },
        },
      },
    });
    // The rules, and the hook that refuses a command writing a file they cannot see.
    expect(JSON.parse(files[join(scratch, 'settings.json')] as string)).toEqual({
      permissions: permissionRules(request()),
      hooks: {
        PreToolUse: [
          {
            matcher: 'Bash',
            hooks: [
              {
                type: 'command',
                command: `${JSON.stringify(process.execPath)} ${JSON.stringify(join(scratch, 'refuse.mjs'))}`,
              },
            ],
          },
        ],
      },
    });
    expect(files[join(scratch, 'refuse.mjs')]).toBe(refusalHook());
    expect(files[join(scratch, 'instructions.md')]).toBe(request().instructions);
    for (const file of spec.files) expect(file.path.startsWith(scratch)).toBe(true);
  });

  it('resumes the session it is given, with the same flags', () => {
    const adapter = claudeAdapter({ command: '/usr/bin/node', args: ['fake-agent.mjs'] });
    const spec = adapter.resume(request({ prompt: 'The checks failed.', model: 'opus' }), 'abc');
    expect(spec.command).toBe('/usr/bin/node');
    expect(spec.args[0]).toBe('fake-agent.mjs');
    expect(flag(spec.args, '--resume')).toBe('abc');
    expect(flag(spec.args, '--model')).toBe('opus');
    expect(spec.args).not.toContain('--session-id');
    expect(spec.stdin).toBe('The checks failed.');
  });

  it('maps each profile to a permission mode', () => {
    for (const [profile, mode] of Object.entries(CLAUDE_MODES)) {
      const spec = claudeAdapter().start(
        request({ permissions: profile as AgentRequest['permissions'], openConsent: true }),
      );
      expect(flag(spec.args, '--permission-mode')).toBe(mode);
    }
  });

  it('refuses to build an open run without this machine’s consent', () => {
    const adapter = claudeAdapter();
    expect(() => adapter.start(request({ permissions: 'open' }))).toThrow(/consent/);
    expect(() => adapter.resume(request({ permissions: 'open', openConsent: false }), 's')).toThrow(
      /consent/,
    );
  });

  it('gives every run but an open one the hook that refuses writing through a read', () => {
    const settings = (permissions: AgentRequest['permissions']) => {
      const spec = claudeAdapter().start(request({ permissions, openConsent: true }));
      const file = spec.files.find((each) => each.path.endsWith('settings.json'));
      return JSON.parse(file?.content ?? '{}');
    };
    for (const permissions of ['guarded', 'auto', 'read-only'] as const) {
      expect(settings(permissions).hooks.PreToolUse[0].matcher).toBe('Bash');
    }
    expect(settings('open').hooks).toBeUndefined();
  });

  it('never gives a read-only run the bridge, and leaves it out when asked to', () => {
    const readOnly = claudeAdapter().start(request({ permissions: 'read-only' }));
    expect(readOnly.args).not.toContain('--permission-prompt-tool');
    const unbridged = claudeAdapter().start(request({ bridge: false }));
    expect(unbridged.args).not.toContain('--permission-prompt-tool');
  });

  it('never asks for a spend limit of nothing', () => {
    const tiny = claudeAdapter().start(request({ limits: { maxTurns: 1, maxBudgetUsd: 0 } }));
    expect(flag(tiny.args, '--max-budget-usd')).toBe('0.01');
    const odd = claudeAdapter().start(request({ limits: { maxTurns: 1, maxBudgetUsd: 2.346 } }));
    expect(flag(odd.args, '--max-budget-usd')).toBe('2.35');
  });
});

describe('permission rules', () => {
  it('lets a guarded run use the declared commands, read-only git, add and commit', () => {
    const { allow, deny } = permissionRules(request());
    expect(allow).toEqual(
      expect.arrayContaining([
        'Read',
        'Bash(npm test)',
        'Bash(npm ci && npm run build)',
        'Bash(npm ci)',
        'Bash(npm run build)',
        'Bash(git status)',
        'Bash(git diff *)',
        'Bash(git add *)',
        'Bash(git commit *)',
        'mcp__clara',
      ]),
    );
    expect(allow.some((rule) => rule.startsWith('Bash(git push'))).toBe(false);
    expect(new Set(allow).size).toBe(allow.length);
    expect(deny).toEqual(ALWAYS_DENIED);
  });

  it('refuses pushing and rewriting in every profile', () => {
    for (const permissions of ['guarded', 'auto', 'open', 'read-only'] as const) {
      const { deny } = permissionRules(request({ permissions }));
      expect(deny).toEqual(expect.arrayContaining(['Bash(git push)', 'Bash(git push *)']));
      expect(deny).toEqual(
        expect.arrayContaining(['Bash(git reset --hard *)', 'Bash(git rebase *)']),
      );
    }
  });

  it('gives auto and open runs Clara’s tools and leaves the rest to the agent', () => {
    expect(permissionRules(request({ permissions: 'auto' })).allow).toEqual(['mcp__clara']);
    expect(permissionRules(request({ permissions: 'open' })).allow).toEqual(['mcp__clara']);
  });

  it('lets a read-only run read, and use only the Clara tools that read and the one it is for', () => {
    const { allow, deny } = permissionRules(
      request({ permissions: 'read-only', claraWrites: ['clara_review'] }),
    );
    // Refused outright, so an allow in the person's own settings cannot open them.
    expect(deny).toEqual([...ALWAYS_DENIED, 'Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
    expect(allow).not.toContain('mcp__clara');
    expect(allow).not.toContain('Bash(git add *)');
    expect(allow).not.toContain('Bash(npm test)');
    expect(allow).toContain('Bash(git diff *)');
    expect(allow).toContain('mcp__clara__clara_review');
    expect(allow).not.toContain('mcp__clara__clara_plan_propose');
    // A planner may propose a plan and may not review; a run that names none may do neither.
    const planner = permissionRules(
      request({ permissions: 'read-only', claraWrites: ['clara_plan_propose'] }),
    ).allow;
    expect(planner).toContain('mcp__clara__clara_plan_propose');
    expect(planner).not.toContain('mcp__clara__clara_review');
    const bare = permissionRules(request({ permissions: 'read-only' })).allow;
    expect(bare.filter((rule) => rule.startsWith('mcp__clara__'))).toEqual(
      READ_ONLY_CLARA_TOOLS.map((tool) => `mcp__clara__${tool}`),
    );
  });

  it('names real Clara tools for read-only runs, every one of them only reading', () => {
    const tools = new Map(TOOLS.map((tool) => [tool.name, tool]));
    for (const name of READ_ONLY_CLARA_TOOLS) {
      const tool = tools.get(name);
      expect(tool, name).toBeDefined();
      expect(readsOnly(tool as (typeof TOOLS)[number]), name).toBe(true);
    }
  });

  it.each([
    ['npm test', ['Bash(npm test)']],
    ['  npm test  ', ['Bash(npm test)']],
    ['npm ci && npm test', ['Bash(npm ci && npm test)', 'Bash(npm ci)', 'Bash(npm test)']],
    ['a; b || c | d', ['Bash(a; b || c | d)', 'Bash(a)', 'Bash(b)', 'Bash(c)', 'Bash(d)']],
    ['npm test && npm test', ['Bash(npm test && npm test)', 'Bash(npm test)']],
    ['rm -f *.tmp', []],
    ['node -e "go()"', []],
    ['echo $(whoami)', []],
    ['echo `whoami`', []],
    ['npm ci && rm -f *.tmp', ['Bash(npm ci)']],
    ['', []],
  ])('allows %j as %j', (command, rules) => {
    expect(commandRules(command)).toEqual(rules);
  });
});

describe('finding Claude Code', () => {
  /** A probe that answers from a table, and remembers what it was asked. */
  function table(answers: Record<string, { code: number | null; stdout: string } | undefined>) {
    const asked: string[] = [];
    const probe: Probe = async (command, args) => {
      const key = [command, ...args].join(' ');
      asked.push(key);
      return answers[key];
    };
    return { probe, asked };
  }

  it('reads the version and whether it is signed in, and nothing else', async () => {
    const { probe, asked } = table({
      'claude --version': { code: 0, stdout: '2.1.327 (Claude Code)\n' },
      'claude auth status --json': {
        code: 0,
        stdout: '{"loggedIn":true,"authMethod":"claude.ai","email":"someone@example.com"}',
      },
    });
    const found = await claudeAdapter({ probe }).detect({});
    expect(found).toEqual({ installed: true, version: '2.1.327', signedIn: true });
    expect(JSON.stringify(found)).not.toContain('example.com');
    expect(asked).toEqual(['claude --version', 'claude auth status --json']);
  });

  it('says it is not installed when it cannot start or fails to say its version', async () => {
    expect(await claudeAdapter({ probe: table({}).probe }).detect({})).toEqual({
      installed: false,
    });
    const failing = table({ 'claude --version': { code: 1, stdout: '' } });
    expect(await claudeAdapter({ probe: failing.probe }).detect({})).toEqual({ installed: false });
  });

  it('leaves out what it could not tell', async () => {
    const { probe } = table({
      'claude --version': { code: 0, stdout: 'Claude Code, a development build\n' },
      'claude auth status --json': { code: 1, stdout: 'error: unknown command "auth"' },
    });
    expect(await claudeAdapter({ probe }).detect({})).toEqual({ installed: true });
    const odd = table({
      'claude --version': { code: 0, stdout: '2.2.0-beta.1\n' },
      'claude auth status --json': { code: 0, stdout: '{"loggedIn":"yes"}' },
    });
    expect(await claudeAdapter({ probe: odd.probe }).detect({})).toEqual({
      installed: true,
      version: '2.2.0-beta.1',
    });
  });

  // Node itself answers here, and a full test run under coverage can load a machine enough for
  // it to take seconds to start, so the probe waits longer than Clara's own ten seconds, as the
  // fake agent's does (test/helpers/agents.ts).
  it('runs a real command to find out', { timeout: 150_000 }, async () => {
    const dir = tempDir('clara-claude-');
    const script = join(dir, 'claude.mjs');
    writeFileSync(
      script,
      [
        "const args = process.argv.slice(2).join(' ');",
        "if (args === '--version') console.log('2.1.327 (Claude Code)');",
        "else if (args === 'auth status --json') console.log(JSON.stringify({ loggedIn: process.env.SIGNED_IN === '1' }));",
        'else process.exit(2);',
      ].join('\n'),
    );
    chmodSync(script, 0o755);
    const probe = probeWithin(60_000);
    const adapter = claudeAdapter({ command: process.execPath, args: [script], probe });
    expect(await adapter.detect({ ...process.env, SIGNED_IN: '1' })).toEqual({
      installed: true,
      version: '2.1.327',
      signedIn: true,
    });
    const missing = claudeAdapter({ command: join(dir, 'no-such-agent'), probe });
    expect((await missing.detect(process.env)).installed).toBe(false);
  });
});
