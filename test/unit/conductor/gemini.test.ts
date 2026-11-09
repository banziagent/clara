/**
 * The Gemini CLI adapter, from Gemini CLI's documentation (docs/VERIFIED.md, part 2, section 2,
 * and its policy engine reference): the command and policy it builds for each profile, and what
 * it reads from `--output-format stream-json`. The docs give the event shapes but no example
 * stream, so the streams here are built from those shapes; the adapter has never run the CLI.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GEMINI_LEAD,
  GEMINI_MODES,
  geminiAdapter,
  geminiParser,
  geminiPolicy,
} from '../../../library/conductor/adapters/gemini.js';
import { agentRequest, parseAll, probeTable, SCRATCH, WORKTREE } from '../../helpers/adapters.js';

const line = (value: unknown) => JSON.stringify(value);

describe('reading gemini --output-format stream-json', () => {
  it('reads a run: its session, its tools, its last message and its tokens', () => {
    const stream = [
      line({ type: 'init', session_id: 'g-1', model: 'gemini-2.5-pro' }),
      line({ type: 'message', role: 'user', content: 'Work on CLA-12.' }),
      line({ type: 'message', role: 'assistant', content: 'Reading the ', delta: true }),
      line({ type: 'message', role: 'assistant', content: 'session code.', delta: true }),
      line({
        type: 'tool_use',
        tool_name: 'read_file',
        tool_id: 't1',
        parameters: { absolute_path: join(WORKTREE, 'src', 'auth.ts') },
      }),
      line({ type: 'tool_result', tool_id: 't1', status: 'success', output: '…' }),
      line({
        type: 'tool_use',
        tool_name: 'run_shell_command',
        tool_id: 't2',
        parameters: { command: 'curl https://example.com' },
      }),
      line({
        type: 'tool_result',
        tool_id: 't2',
        status: 'error',
        error: { type: 'tool_execution_denied', message: 'Denied by policy.' },
      }),
      line({
        type: 'tool_use',
        tool_name: 'run_shell_command',
        tool_id: 't3',
        parameters: { command: 'npm test' },
      }),
      line({
        type: 'tool_result',
        tool_id: 't3',
        status: 'error',
        error: { type: 'shell_error', message: 'Exit code 1' },
      }),
      line({ type: 'error', severity: 'warning', message: 'Slow response.' }),
      line({
        type: 'message',
        role: 'assistant',
        content: 'Fixed the refresh. Tests pass.',
        delta: true,
      }),
      line({
        type: 'result',
        status: 'success',
        stats: { total_tokens: 130, input_tokens: 100, output_tokens: 30 },
      }),
    ].join('\n');
    expect(parseAll(geminiParser, stream, { code: 0 })).toEqual([
      { type: 'session', id: 'g-1', model: 'gemini-2.5-pro' },
      { type: 'text', text: 'Reading the session code.' },
      { type: 'tool', name: 'read_file', summary: 'read_file src/auth.ts' },
      {
        type: 'tool',
        name: 'run_shell_command',
        summary: 'run_shell_command: curl https://example.com',
      },
      {
        type: 'permission_denied',
        tool: 'run_shell_command',
        summary: 'run_shell_command: curl https://example.com',
      },
      { type: 'tool', name: 'run_shell_command', summary: 'run_shell_command: npm test' },
      { type: 'text', text: 'Fixed the refresh. Tests pass.' },
      {
        type: 'usage',
        input_tokens: 100,
        output_tokens: 30,
        turns: null,
        cost_usd: null,
        cumulative: false,
      },
      { type: 'result', ok: true, text: 'Fixed the refresh. Tests pass.' },
    ]);
  });

  it('ends with an error on a failed result, its own turn limit, or an exit without a result', () => {
    const failed = line({
      type: 'result',
      status: 'error',
      error: { type: 'api', message: 'Quota exceeded.' },
    });
    expect(parseAll(geminiParser, failed, { code: 1 }).at(-1)).toEqual({
      type: 'result',
      ok: false,
      stop: 'error',
      text: 'Quota exceeded.',
    });
    expect(parseAll(geminiParser, failed, { code: 53 }).at(-1)).toMatchObject({
      ok: false,
      stop: 'error',
      text: expect.stringContaining('turn limit in its own settings'),
    });
    expect(parseAll(geminiParser, '', { code: 42, stderr: 'Unknown argument' })).toEqual([
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: 'Gemini CLI stopped with exit code 42. Unknown argument',
      },
    ]);
    const quiet = line({ type: 'message', role: 'assistant', content: 'Which database?' });
    expect(parseAll(geminiParser, quiet, { code: 0 })).toEqual([
      { type: 'text', text: 'Which database?' },
      { type: 'result', ok: true, text: 'Which database?' },
    ]);
  });

  it('hides a secret in what it shows', () => {
    const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
    const stream = line({
      type: 'tool_use',
      tool_name: 'run_shell_command',
      tool_id: 't',
      parameters: { command: `GH_TOKEN=${token} gh pr list` },
    });
    expect(JSON.stringify(parseAll(geminiParser, stream))).not.toContain(token);
  });
});

describe('the command for gemini', () => {
  it('starts a run in the worktree with the prompt on stdin and Clara’s policy beside it', () => {
    const request = agentRequest({ model: 'gemini-2.5-pro' });
    const spec = geminiAdapter().start(request);
    const folder = join(SCRATCH, 'gemini-policy');
    expect(spec.command).toBe('gemini');
    expect(spec.args).toEqual([
      '--output-format',
      'stream-json',
      '--approval-mode',
      'auto_edit',
      '--admin-policy',
      folder,
      '--model',
      'gemini-2.5-pro',
      '--prompt',
      GEMINI_LEAD,
    ]);
    expect(spec.cwd).toBe(WORKTREE);
    expect(spec.stdin).toBe(`${request.instructions}\n\n---\n\nWork on CLA-12.`);
    expect(spec.files).toEqual([
      { path: join(folder, 'clara.toml'), content: geminiPolicy(request) },
    ]);
    // Never a flag that trusts the folder, which would load its .gemini/ without asking.
    expect(spec.args).not.toContain('--skip-trust');
  });

  it('allows git’s reads, committing and the board’s commands, and refuses pushing in every profile', () => {
    const guarded = geminiPolicy(agentRequest());
    expect(guarded).toContain('commandPrefix = "git commit"\ndecision = "allow"\npriority = 100');
    expect(guarded).toContain('commandPrefix = "npm test"\ndecision = "allow"');
    // A chain is allowed part by part, as Gemini checks each command in it.
    expect(guarded).toContain('commandPrefix = "npm ci && npm run build"');
    expect(guarded).toContain('commandPrefix = "npm run build"');
    for (const permissions of ['guarded', 'auto', 'open', 'read-only'] as const) {
      const policy = geminiPolicy(agentRequest({ permissions, openConsent: true }));
      expect(policy).toContain('commandPrefix = "git push"\ndecision = "deny"\npriority = 900');
      // A git read naming --output, or redirected, would write a file no prefix looks at.
      const refuses = /commandRegex = "(.*)"\ndecision = "deny"\npriority = 900/.exec(policy);
      const pattern = new RegExp(JSON.parse(`"${refuses?.[1]}"`));
      expect(pattern.test('git log --output=/home/me/.bashrc')).toBe(true);
      expect(pattern.test('git log -1 > x')).toBe(true);
      expect(pattern.test('git log --oneline')).toBe(false);
      expect(geminiAdapter().start(agentRequest({ permissions, openConsent: true })).args).toEqual(
        expect.arrayContaining(['--approval-mode', GEMINI_MODES[permissions]]),
      );
    }
    expect(geminiPolicy(agentRequest({ permissions: 'read-only' }))).not.toContain('"allow"');
    // A command is a TOML string: quotes and backslashes in it cannot end it early.
    expect(geminiPolicy(agentRequest({ commands: ['echo "a\\b"'] }))).toContain(
      'commandPrefix = "echo \\"a\\\\b\\""',
    );
  });

  it('refuses to build an open run without this machine’s consent, and never resumes', () => {
    expect(() => geminiAdapter().start(agentRequest({ permissions: 'open' }))).toThrow(/consent/);
    expect(() => geminiAdapter().resume(agentRequest(), 'g-1')).toThrow(/cannot continue/);
  });

  it('is labelled experimental, has no Clara tools, and asks the repository’s .gemini/ to be trusted', async () => {
    const adapter = geminiAdapter();
    expect(adapter.experimental).toBe(true);
    expect(adapter.projectFiles).toEqual(['.gemini/']);
    expect(adapter.capabilities).toMatchObject({ mcp: false, resume: false, permissions: true });
    const { probe } = probeTable({ 'gemini --version': { code: 0, stdout: '0.41.2\n' } });
    expect(await geminiAdapter({ probe }).detect({})).toEqual({
      installed: true,
      version: '0.41.2',
    });
  });
});
