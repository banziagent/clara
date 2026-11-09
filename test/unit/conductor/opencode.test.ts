/**
 * The OpenCode adapter, from OpenCode 2.x's documentation and source (docs/VERIFIED.md, part 2,
 * section 5, and its permissions reference): the command and rules it builds for each profile,
 * and what it reads from `--format json`. The event shapes come from OpenCode's source, not an
 * example; the adapter has never run the CLI.
 */
import { describe, expect, it } from 'vitest';
import {
  opencodeAdapter,
  opencodeConfig,
  opencodeParser,
  opencodeRules,
} from '../../../library/conductor/adapters/opencode.js';
import { agentRequest, parseAll, probeTable, WORKTREE } from '../../helpers/adapters.js';

const line = (type: string, fields: Record<string, unknown> = {}) =>
  JSON.stringify({ type, timestamp: 1, sessionID: 'ses_4f2a1c', ...fields });

/** What OpenCode decides for an action, by its documented rule: the last match wins. */
function decide(rules: ReturnType<typeof opencodeRules>, action: string, resource: string) {
  const matches = (pattern: string, value: string) => {
    const source = pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.');
    const shellSuffix = pattern.endsWith(' *') ? `|${source.slice(0, -3)}` : '';
    return new RegExp(`^(?:${source}${shellSuffix})$`).test(value);
  };
  let effect = 'ask';
  for (const rule of rules) {
    if (matches(rule.action, action) && matches(rule.resource, resource)) effect = rule.effect;
  }
  return effect;
}

describe('reading opencode run --format json', () => {
  it('reads a run: its session, its tools, its words, and its tokens and spend step by step', () => {
    const stream = [
      line('step_start', { part: { type: 'step-start' } }),
      line('text', { part: { type: 'text', text: 'Reading the session code.\n' } }),
      line('tool_use', {
        part: {
          type: 'tool',
          tool: 'read',
          state: {
            status: 'completed',
            input: { filePath: `${WORKTREE}/src/auth.ts` },
            output: '…',
          },
        },
      }),
      line('tool_use', {
        part: {
          type: 'tool',
          tool: 'bash',
          state: {
            status: 'error',
            input: { command: 'git push origin HEAD' },
            error: 'The user rejected permission to use this specific tool call.',
          },
        },
      }),
      line('step_finish', {
        part: {
          type: 'step-finish',
          reason: 'tool-calls',
          cost: 0.0125,
          tokens: { input: 1200, output: 80, reasoning: 0, cache: { read: 0, write: 0 } },
        },
      }),
      line('tool_use', {
        part: {
          type: 'tool',
          tool: 'bash',
          state: { status: 'completed', input: { command: 'npm test' }, output: 'ok' },
        },
      }),
      line('text', { part: { type: 'text', text: 'Fixed the refresh. Tests pass.' } }),
      line('step_finish', {
        part: {
          type: 'step-finish',
          reason: 'stop',
          cost: 0.0075,
          tokens: { input: 300, output: 40 },
        },
      }),
    ].join('\n');
    expect(parseAll(opencodeParser, stream, { code: 0 })).toEqual([
      { type: 'session', id: 'ses_4f2a1c' },
      { type: 'text', text: 'Reading the session code.' },
      { type: 'tool', name: 'read', summary: 'read src/auth.ts' },
      { type: 'tool', name: 'bash', summary: 'bash: git push origin HEAD' },
      { type: 'permission_denied', tool: 'bash', summary: 'bash: git push origin HEAD' },
      {
        type: 'usage',
        input_tokens: 1200,
        output_tokens: 80,
        turns: 1,
        cost_usd: 0.0125,
        cumulative: false,
      },
      { type: 'tool', name: 'bash', summary: 'bash: npm test' },
      { type: 'text', text: 'Fixed the refresh. Tests pass.' },
      {
        type: 'usage',
        input_tokens: 1500,
        output_tokens: 120,
        turns: 2,
        cost_usd: 0.02,
        cumulative: false,
      },
      { type: 'result', ok: true, text: 'Fixed the refresh. Tests pass.' },
    ]);
  });

  it('ends with its last error, or the exit code, when the process fails', () => {
    const failed = line('error', {
      error: { type: 'ProviderAuthError', message: 'No API key for anthropic.' },
    });
    expect(parseAll(opencodeParser, failed, { code: 1 })).toEqual([
      { type: 'session', id: 'ses_4f2a1c' },
      { type: 'error', message: 'No API key for anthropic.' },
      { type: 'result', ok: false, stop: 'error', text: 'No API key for anthropic.' },
    ]);
    expect(parseAll(opencodeParser, '', { code: 3, stderr: 'Unknown option' })).toEqual([
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: 'OpenCode stopped with exit code 3. Unknown option',
      },
    ]);
  });

  it('hides a secret in what it shows', () => {
    const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
    const stream = line('tool_use', {
      part: {
        tool: 'bash',
        state: { status: 'completed', input: { command: `GH_TOKEN=${token} gh pr list` } },
      },
    });
    expect(JSON.stringify(parseAll(opencodeParser, stream))).not.toContain(token);
  });
});

describe('the rules of an opencode run', () => {
  it('lets a guarded run read, edit, commit and run its checks, and nothing else', () => {
    const rules = opencodeRules(agentRequest());
    expect(decide(rules, 'read', 'src/auth.ts')).toBe('allow');
    expect(decide(rules, 'read', '.env')).toBe('ask');
    expect(decide(rules, 'edit', 'src/auth.ts')).toBe('allow');
    expect(decide(rules, 'shell', 'git commit -m "Refresh"')).toBe('allow');
    expect(decide(rules, 'shell', 'git status')).toBe('allow');
    expect(decide(rules, 'shell', 'npm test')).toBe('allow');
    expect(decide(rules, 'shell', 'npm run build')).toBe('allow');
    expect(decide(rules, 'clara_block', '*')).toBe('allow');
    // Asked, which a headless run refuses.
    expect(decide(rules, 'shell', 'curl https://example.com')).toBe('ask');
    expect(decide(rules, 'webfetch', 'https://example.com')).toBe('ask');
    expect(decide(rules, 'external_directory', '/home/someone/*')).toBe('deny');
    expect(decide(rules, 'shell', 'git push origin HEAD')).toBe('deny');
    expect(decide(rules, 'shell', 'git push')).toBe('deny');
    // Reads that would write a file: git's --output, and a redirection.
    expect(decide(rules, 'shell', 'git diff main')).toBe('allow');
    expect(decide(rules, 'shell', 'git log --output=/home/me/.bashrc')).toBe('deny');
    expect(decide(rules, 'shell', 'git log -1 > /home/me/.bashrc')).toBe('deny');
  });

  it('lets a read-only run read and nothing more, and an open run anything but pushing', () => {
    const readOnly = opencodeRules(agentRequest({ permissions: 'read-only' }));
    expect(decide(readOnly, 'read', 'src/auth.ts')).toBe('allow');
    expect(decide(readOnly, 'shell', 'git diff main')).toBe('allow');
    expect(decide(readOnly, 'edit', 'src/auth.ts')).toBe('ask');
    expect(decide(readOnly, 'shell', 'git commit -m x')).toBe('ask');
    expect(decide(readOnly, 'shell', 'npm test')).toBe('ask');
    const open = opencodeRules(agentRequest({ permissions: 'open', openConsent: true }));
    expect(decide(open, 'shell', 'curl https://example.com')).toBe('ask');
    expect(decide(open, 'shell', 'git push --force')).toBe('deny');
    expect(decide(open, 'shell', 'git reset --hard HEAD~1')).toBe('deny');
    expect(decide(open, 'shell', 'git show --output=x')).toBe('deny');
  });
});

describe('the command for opencode', () => {
  it('starts a run in the worktree with the prompt on stdin and the rules and Clara’s tools inline', () => {
    const request = agentRequest({ model: 'anthropic/claude-sonnet-5-5' });
    const spec = opencodeAdapter().start(request);
    expect(spec.command).toBe('opencode');
    expect(spec.args).toEqual([
      'run',
      '--standalone',
      '--format',
      'json',
      '--model',
      'anthropic/claude-sonnet-5-5',
    ]);
    expect(spec.cwd).toBe(WORKTREE);
    expect(spec.env.PWD).toBe(WORKTREE);
    expect(spec.env.CLARA_RUN).toBe(request.env.CLARA_RUN);
    expect(spec.stdin).toBe(`${request.instructions}\n\n---\n\nWork on CLA-12.`);
    const config = JSON.parse(spec.env.OPENCODE_CONFIG_CONTENT ?? '{}');
    expect(config).toEqual(JSON.parse(opencodeConfig(request)));
    expect(config.mcp.servers.clara).toEqual({
      type: 'local',
      command: ['/usr/local/bin/node', '/opt/clara/dist/cli.js', 'mcp'],
      environment: request.mcp.env,
    });
    expect(spec.args).not.toContain('--auto');
  });

  it('continues a session with the new message alone', () => {
    const spec = opencodeAdapter().resume(
      agentRequest({ prompt: 'The checks failed.' }),
      'ses_4f2a1c',
    );
    expect(spec.args.slice(-2)).toEqual(['--session', 'ses_4f2a1c']);
    expect(spec.stdin).toBe('The checks failed.');
  });

  it('builds an open run only with this machine’s consent', () => {
    expect(() => opencodeAdapter().start(agentRequest({ permissions: 'open' }))).toThrow(/consent/);
    expect(
      opencodeAdapter().start(agentRequest({ permissions: 'open', openConsent: true })).args,
    ).toContain('--auto');
  });

  it('is labelled experimental, has Clara’s tools, and asks its config and plugins to be trusted', async () => {
    const adapter = opencodeAdapter();
    expect(adapter.experimental).toBe(true);
    expect(adapter.projectFiles).toEqual(['opencode.json', 'opencode.jsonc', '.opencode/']);
    expect(adapter.capabilities).toMatchObject({ mcp: true, resume: true, usage: true });
    const { probe } = probeTable({ 'opencode --version': { code: 0, stdout: '2.3.0\n' } });
    expect(await opencodeAdapter({ probe }).detect({})).toEqual({
      installed: true,
      version: '2.3.0',
    });
  });
});
