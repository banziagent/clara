/**
 * The Cursor CLI adapter, from Cursor's documentation (docs/VERIFIED.md, part 2, section 4): the
 * command it builds for each profile, the prompt file it points the agent at, and what it reads
 * from `--output-format stream-json`. The adapter has never run the CLI.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CURSOR_MODES,
  cursorAdapter,
  cursorParser,
} from '../../../library/conductor/adapters/cursor.js';
import { agentRequest, parseAll, probeTable, SCRATCH, WORKTREE } from '../../helpers/adapters.js';

const line = (value: unknown) => JSON.stringify(value);
const CHAT = 'c9a1e0f2-3b4d-4e5f-8a6b-7c8d9e0f1a2b';

const STREAM = [
  line({
    type: 'system',
    subtype: 'init',
    apiKeySource: 'login',
    cwd: WORKTREE,
    session_id: CHAT,
    model: 'gpt-5.5',
    permissionMode: 'default',
  }),
  line({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text: 'Read the file.' }] },
    session_id: CHAT,
  }),
  line({
    type: 'assistant',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: 'I will read the refresh code first.' }],
    },
    session_id: CHAT,
  }),
  line({
    type: 'tool_call',
    subtype: 'started',
    call_id: 'call-1',
    tool_call: { readToolCall: { args: { path: join(WORKTREE, 'src', 'auth', 'refresh.ts') } } },
    session_id: CHAT,
  }),
  line({
    type: 'tool_call',
    subtype: 'completed',
    call_id: 'call-1',
    tool_call: {
      readToolCall: {
        args: { path: join(WORKTREE, 'src', 'auth', 'refresh.ts') },
        result: { success: { content: 'export …', totalLines: 40 } },
      },
    },
    session_id: CHAT,
  }),
  line({
    type: 'tool_call',
    subtype: 'started',
    call_id: 'call-2',
    tool_call: { shellToolCall: { args: { command: 'git push origin HEAD' } } },
    session_id: CHAT,
  }),
  line({
    type: 'tool_call',
    subtype: 'completed',
    call_id: 'call-2',
    tool_call: {
      shellToolCall: {
        args: { command: 'git push origin HEAD' },
        result: { rejected: { reason: 'Not allowed in the sandbox' } },
      },
    },
    session_id: CHAT,
  }),
  line({
    type: 'tool_call',
    subtype: 'started',
    call_id: 'call-3',
    tool_call: { function: { name: 'grep', arguments: '{"pattern":"refreshToken"}' } },
    session_id: CHAT,
  }),
  line({
    type: 'assistant',
    message: {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Fixed the refresh ' },
        { type: 'text', text: 'and committed it.' },
      ],
    },
    session_id: CHAT,
  }),
  line({
    type: 'result',
    subtype: 'success',
    is_error: false,
    duration_ms: 51234,
    duration_api_ms: 40210,
    result: 'Fixed the refresh and committed it.',
    session_id: CHAT,
  }),
].join('\n');

describe('reading cursor-agent --output-format stream-json', () => {
  it('reads the chat, its words, its tools, a refusal and its result', () => {
    expect(parseAll(cursorParser, STREAM, { code: 0 })).toEqual([
      { type: 'session', id: CHAT, model: 'gpt-5.5' },
      { type: 'text', text: 'I will read the refresh code first.' },
      { type: 'tool', name: 'read', summary: 'read src/auth/refresh.ts' },
      { type: 'tool', name: 'shell', summary: 'shell: git push origin HEAD' },
      { type: 'permission_denied', tool: 'shell', summary: 'shell: git push origin HEAD' },
      { type: 'tool', name: 'grep', summary: 'grep refreshToken' },
      { type: 'text', text: 'Fixed the refresh and committed it.' },
      { type: 'result', ok: true, text: 'Fixed the refresh and committed it.' },
    ]);
  });

  it('ends with an error from its result, or from stderr when it printed no JSON', () => {
    const failed = line({
      type: 'result',
      subtype: 'error',
      is_error: true,
      result: 'The model is not available on this plan.',
    });
    expect(parseAll(cursorParser, failed, { code: 1 })).toEqual([
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: 'The model is not available on this plan.',
      },
    ]);
    expect(
      parseAll(cursorParser, '', { code: 1, stderr: 'Authentication required. Run agent login.' }),
    ).toEqual([
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: 'Cursor CLI stopped with exit code 1. Authentication required. Run agent login.',
      },
    ]);
    expect(
      parseAll(
        cursorParser,
        line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }] } }),
        { code: 0 },
      ),
    ).toEqual([
      { type: 'text', text: 'Done.' },
      { type: 'result', ok: true, text: 'Done.' },
    ]);
  });

  it('skips what it cannot read and hides a secret', () => {
    const token = `sk-proj-${'a1B2c3D4e5'.repeat(6)}`;
    const stream = [
      'not json',
      line({ type: 'tool_call', subtype: 'started', call_id: 'x', tool_call: {} }),
      line({
        type: 'assistant',
        message: { content: [{ type: 'text', text: `The key is ${token}.` }] },
      }),
    ].join('\n');
    const events = parseAll(cursorParser, stream, { code: 0 });
    expect(events[0]).toEqual({ type: 'tool', name: 'tool', summary: 'tool' });
    expect(JSON.stringify(events)).not.toContain(token);
  });
});

describe('the command for cursor-agent', () => {
  it('points the agent at its prompt in the scratch folder, in a sandbox that can commit', () => {
    const request = agentRequest({ model: 'gpt-5.5' });
    const spec = cursorAdapter().start(request);
    const prompt = join(SCRATCH, 'prompt.md');
    expect(spec.command).toBe('cursor-agent');
    expect(spec.args).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--workspace',
      WORKTREE,
      '--trust',
      '--sandbox',
      'enabled',
      ...(request.commitFolders ?? []).flatMap((folder) => ['--add-dir', folder]),
      '--model',
      'gpt-5.5',
      `Your instructions and your work for this run are in the file ${prompt}. Read all of it before you do anything else, then do what it says.`,
    ]);
    expect(spec.cwd).toBe(WORKTREE);
    expect(spec.stdin).toBe('');
    expect(spec.files).toEqual([
      { path: prompt, content: `${request.instructions}\n\n---\n\nWork on CLA-12.` },
    ]);
    // The ticket is never on the command line, and the repository's MCP servers are never approved.
    expect(spec.args.join(' ')).not.toContain('Work on CLA-12');
    expect(spec.args).not.toContain('--approve-mcps');
  });

  it('holds each profile with Cursor’s own flags, and builds an open run only with consent', () => {
    const args = (permissions: 'guarded' | 'auto' | 'read-only') =>
      cursorAdapter().start(agentRequest({ permissions })).args;
    expect(args('auto')).toEqual(args('guarded'));
    expect(args('read-only')).toEqual(expect.arrayContaining([...CURSOR_MODES['read-only']]));
    expect(args('read-only')).not.toContain('--add-dir');
    expect(args('read-only')).not.toContain('--force');
    expect(() => cursorAdapter().start(agentRequest({ permissions: 'open' }))).toThrow(/consent/);
    const open = cursorAdapter().start(
      agentRequest({ permissions: 'open', openConsent: true }),
    ).args;
    expect(open).toContain('--force');
    expect(open).not.toContain('--sandbox');
  });

  it('is labelled experimental, starts again rather than resuming, and asks .cursor/ to be trusted', async () => {
    const adapter = cursorAdapter();
    expect(adapter.experimental).toBe(true);
    expect(adapter.capabilities).toMatchObject({
      resume: false,
      mcp: false,
      usage: false,
      permissions: true,
    });
    expect(adapter.projectFiles).toEqual(['.cursor/']);
    expect(() => adapter.resume(agentRequest(), CHAT)).toThrow(/starts it again/);
    const { probe } = probeTable({
      'cursor-agent --version': { code: 0, stdout: '2026.10.22-4e1c2f0\n' },
    });
    expect(await cursorAdapter({ probe }).detect({})).toEqual({
      installed: true,
      version: '2026.10.22-4e1c2f0',
    });
    expect(await cursorAdapter({ probe: probeTable({}).probe }).detect({})).toEqual({
      installed: false,
    });
  });
});
