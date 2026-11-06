/**
 * The Antigravity CLI adapter, from Antigravity's documentation (docs/VERIFIED.md, part 2,
 * section 3): the command it builds for each profile and what it reads from `stream-json`. The
 * docs give the event shapes and no example line, so the streams here are built from those
 * shapes; the adapter has never run the CLI.
 */
import { describe, expect, it } from 'vitest';
import {
  ANTIGRAVITY_MODES,
  antigravityAdapter,
  antigravityParser,
} from '../../../library/conductor/adapters/antigravity.js';
import { agentRequest, parseAll, probeTable, WORKTREE } from '../../helpers/adapters.js';

const line = (value: unknown) => JSON.stringify(value);
const step = (fields: Record<string, unknown>) =>
  line({ event: 'step_update', step_update: { conversation_id: 'conv-7', ...fields } });

describe('reading agy --output-format stream-json', () => {
  it('reads a run: its conversation, its tools, its last message and its tokens', () => {
    const stream = [
      line({
        event: 'init',
        init: { cwd: WORKTREE, model: 'gemini-3-pro', permission_mode: 'request-review' },
      }),
      step({ step_index: 0, state: 'DONE', step_type: 'user_input' }),
      step({
        step_index: 1,
        state: 'ACTIVE',
        step_type: 'agent_response',
        text_delta: 'Looking at ',
      }),
      step({
        step_index: 1,
        state: 'DONE',
        step_type: 'agent_response',
        text_delta: 'the session code.',
      }),
      step({
        step_index: 2,
        state: 'ACTIVE',
        step_type: 'tool',
        tool_name: 'view_file',
        tool_info: { name: 'view_file', parameters: { path: `${WORKTREE}/src/auth.ts` } },
      }),
      step({
        step_index: 2,
        state: 'DONE',
        step_type: 'tool',
        tool_info: { name: 'view_file', output: '…' },
      }),
      step({
        step_index: 3,
        state: 'ACTIVE',
        step_type: 'tool',
        tool_info: { name: 'run_command', parameters: { command: 'git commit -m "Refresh"' } },
      }),
      step({
        step_index: 3,
        state: 'DONE',
        step_type: 'tool',
        tool_info: {
          name: 'run_command',
          error: 'Permission required: run_command was not approved.',
        },
      }),
      step({
        step_index: 4,
        state: 'DONE',
        step_type: 'agent_response',
        text_delta: 'I could not commit: git commit needs approval.',
      }),
      line({
        event: 'result',
        result: {
          conversation_id: 'conv-7',
          status: 'SUCCESS',
          response: 'I could not commit: git commit needs approval.',
          num_turns: 3,
          usage: { input_tokens: 900, output_tokens: 120, total_tokens: 1020 },
        },
      }),
    ].join('\n');
    expect(parseAll(antigravityParser, stream, { code: 0 })).toEqual([
      { type: 'session', id: 'conv-7', model: 'gemini-3-pro' },
      { type: 'text', text: 'Looking at the session code.' },
      { type: 'tool', name: 'view_file', summary: 'view_file src/auth.ts' },
      { type: 'tool', name: 'run_command', summary: 'run_command: git commit -m "Refresh"' },
      {
        type: 'permission_denied',
        tool: 'run_command',
        summary: 'run_command: git commit -m "Refresh"',
      },
      { type: 'text', text: 'I could not commit: git commit needs approval.' },
      {
        type: 'usage',
        input_tokens: 900,
        output_tokens: 120,
        turns: 3,
        cost_usd: null,
        cumulative: false,
      },
      { type: 'result', ok: true, text: 'I could not commit: git commit needs approval.' },
    ]);
  });

  it('ends with an error on a conversation that did not succeed, or an exit without a result', () => {
    const failed = line({
      event: 'result',
      result: { status: 'ERROR', error: 'authentication required' },
    });
    expect(parseAll(antigravityParser, failed, { code: 1 }).at(-1)).toEqual({
      type: 'result',
      ok: false,
      stop: 'error',
      text: 'authentication required',
    });
    const waiting = line({ event: 'result', result: { status: 'WAITING' } });
    expect(parseAll(antigravityParser, waiting, { code: 0 }).at(-1)).toMatchObject({
      ok: false,
      text: 'Antigravity ended the conversation as WAITING.',
    });
    expect(parseAll(antigravityParser, '', { code: 2, stderr: 'unknown flag' })).toEqual([
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: 'Antigravity stopped with exit code 2. unknown flag',
      },
    ]);
    expect(
      parseAll(antigravityParser, step({ step_type: 'agent_response', text_delta: 'Done.' }), {
        code: 0,
      }),
    ).toEqual([
      { type: 'session', id: 'conv-7' },
      { type: 'text', text: 'Done.' },
      { type: 'result', ok: true, text: 'Done.' },
    ]);
  });

  it('hides a secret in what it shows', () => {
    const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
    const stream = step({
      step_index: 1,
      step_type: 'tool',
      tool_info: { name: 'run_command', parameters: { command: `GH_TOKEN=${token} gh pr list` } },
    });
    expect(JSON.stringify(parseAll(antigravityParser, stream))).not.toContain(token);
  });
});

describe('the command for agy', () => {
  it('starts a run in the worktree with the rules and the prompt as one user event', () => {
    const request = agentRequest({ model: 'gemini-3-pro' });
    const spec = antigravityAdapter().start(request);
    expect(spec.command).toBe('agy');
    expect(spec.args).toEqual([
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--mode',
      'accept-edits',
      '--model',
      'gemini-3-pro',
    ]);
    expect(spec.cwd).toBe(WORKTREE);
    expect(JSON.parse(spec.stdin)).toEqual({
      event: 'user',
      message: { content: `${request.instructions}\n\n---\n\nWork on CLA-12.` },
    });
    expect(spec.stdin.endsWith('\n')).toBe(true);
  });

  it('continues a conversation with the new message alone', () => {
    const spec = antigravityAdapter().resume(
      agentRequest({ prompt: 'The checks failed.' }),
      'conv-7',
    );
    expect(spec.args.slice(-2)).toEqual(['--conversation', 'conv-7']);
    expect(JSON.parse(spec.stdin).message.content).toBe('The checks failed.');
  });

  it('holds each profile, and refuses to build an open run without consent', () => {
    for (const permissions of ['guarded', 'auto', 'read-only'] as const) {
      expect(antigravityAdapter().start(agentRequest({ permissions })).args).toEqual(
        expect.arrayContaining([...ANTIGRAVITY_MODES[permissions]]),
      );
    }
    expect(() => antigravityAdapter().start(agentRequest({ permissions: 'open' }))).toThrow(
      /consent/,
    );
    const open = antigravityAdapter().start(
      agentRequest({ permissions: 'open', openConsent: true }),
    );
    expect(open.args).toContain('--dangerously-skip-permissions');
  });

  it('is labelled experimental, has no Clara tools, and asks its MCP file to be trusted', async () => {
    const adapter = antigravityAdapter();
    expect(adapter.experimental).toBe(true);
    expect(adapter.projectFiles).toEqual(['.agents/mcp_config.json']);
    expect(adapter.capabilities).toMatchObject({ mcp: false, resume: true, permissions: true });
    const { probe } = probeTable({ 'agy --version': { code: 0, stdout: 'agy 1.4.0\n' } });
    expect(await antigravityAdapter({ probe }).detect({})).toEqual({
      installed: true,
      version: '1.4.0',
    });
  });
});
