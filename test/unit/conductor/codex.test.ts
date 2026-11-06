/**
 * The Codex adapter, from Codex's documentation (docs/VERIFIED.md, part 2, section 1): the
 * command it builds for each profile and what it reads from `codex exec --json`. The first
 * stream is the example in Codex's docs, line for line; the others are built from the event
 * shapes the docs and `exec_events.rs` give, since the adapter has never run the real CLI.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CODEX_SANDBOX,
  codexAdapter,
  codexParser,
} from '../../../library/conductor/adapters/codex.js';
import { agentRequest, parseAll, probeTable, SESSION, WORKTREE } from '../../helpers/adapters.js';

const DOCS_EXAMPLE = [
  '{"type":"thread.started","thread_id":"0199a213-81c0-7800-8aa1-bbab2a035a53"}',
  '{"type":"turn.started"}',
  '{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"bash -lc ls","status":"in_progress"}}',
  '{"type":"item.completed","item":{"id":"item_3","type":"agent_message","text":"Repo contains docs, sdk, and examples directories."}}',
  '{"type":"turn.completed","usage":{"input_tokens":24763,"cached_input_tokens":24448,"output_tokens":122,"reasoning_output_tokens":0}}',
].join('\n');

const line = (value: unknown) => JSON.stringify(value);

describe('reading codex exec --json', () => {
  it('reads the example in Codex’s docs', () => {
    expect(parseAll(codexParser, DOCS_EXAMPLE, { code: 0 })).toEqual([
      { type: 'session', id: '0199a213-81c0-7800-8aa1-bbab2a035a53' },
      { type: 'tool', name: 'shell', summary: 'shell: ls' },
      { type: 'text', text: 'Repo contains docs, sdk, and examples directories.' },
      {
        type: 'usage',
        input_tokens: 24763,
        output_tokens: 122,
        turns: null,
        cost_usd: null,
        cumulative: false,
      },
      { type: 'result', ok: true, text: 'Repo contains docs, sdk, and examples directories.' },
    ]);
  });

  it('shows each tool once, says which were declined, and ends on the last message', () => {
    const stream = [
      line({ type: 'thread.started', thread_id: 'th-1' }),
      line({
        type: 'item.started',
        item: {
          id: 'i1',
          type: 'command_execution',
          command: "bash -lc 'npm test'",
          status: 'in_progress',
        },
      }),
      line({
        type: 'item.completed',
        item: {
          id: 'i1',
          type: 'command_execution',
          command: "bash -lc 'npm test'",
          exit_code: 1,
          status: 'failed',
        },
      }),
      line({
        type: 'item.completed',
        item: {
          id: 'i2',
          type: 'file_change',
          changes: [
            { path: join(WORKTREE, 'src', 'auth.ts'), kind: 'update' },
            { path: 'src/auth.test.ts', kind: 'add' },
          ],
          status: 'completed',
        },
      }),
      line({
        type: 'item.started',
        item: {
          id: 'i3',
          type: 'mcp_tool_call',
          server: 'clara',
          tool: 'clara_checkpoint',
          arguments: { id: 'CLA-12' },
          status: 'in_progress',
        },
      }),
      line({
        type: 'item.started',
        item: {
          id: 'i4',
          type: 'command_execution',
          command: 'curl https://example.com',
          status: 'in_progress',
        },
      }),
      line({
        type: 'item.completed',
        item: {
          id: 'i4',
          type: 'command_execution',
          command: 'curl https://example.com',
          status: 'declined',
        },
      }),
      line({
        type: 'item.completed',
        item: { id: 'i5', type: 'web_search', query: 'vitest fake timers' },
      }),
      line({ type: 'item.completed', item: { id: 'i6', type: 'reasoning', text: 'Thinking.' } }),
      line({
        type: 'item.completed',
        item: { id: 'i7', type: 'agent_message', text: 'Fixed it.' },
      }),
      line({
        type: 'item.completed',
        item: { id: 'i8', type: 'agent_message', text: 'Tests pass.' },
      }),
      line({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } }),
      line({ type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 1 } }),
      'not json',
    ].join('\n');
    expect(parseAll(codexParser, stream, { code: 0 })).toEqual([
      { type: 'session', id: 'th-1' },
      { type: 'tool', name: 'shell', summary: 'shell: npm test' },
      { type: 'tool', name: 'edit', summary: 'edit src/auth.ts, src/auth.test.ts' },
      { type: 'tool', name: 'mcp__clara__clara_checkpoint', summary: 'clara_checkpoint CLA-12' },
      { type: 'tool', name: 'shell', summary: 'shell: curl https://example.com' },
      { type: 'permission_denied', tool: 'shell', summary: 'shell: curl https://example.com' },
      { type: 'tool', name: 'web_search', summary: 'web_search vitest fake timers' },
      { type: 'text', text: 'Fixed it.' },
      { type: 'text', text: 'Tests pass.' },
      {
        type: 'usage',
        input_tokens: 10,
        output_tokens: 2,
        turns: null,
        cost_usd: null,
        cumulative: false,
      },
      { type: 'result', ok: true, text: 'Tests pass.' },
      // Running totals for the call, so the last one is the call's.
      {
        type: 'usage',
        input_tokens: 15,
        output_tokens: 3,
        turns: null,
        cost_usd: null,
        cumulative: false,
      },
      { type: 'result', ok: true, text: 'Tests pass.' },
    ]);
  });

  it('ends with an error on a failed turn, or on an exit without one', () => {
    const failed = [
      line({ type: 'error', message: 'stream disconnected' }),
      line({ type: 'turn.failed', error: { message: 'Quota exceeded.' } }),
    ].join('\n');
    expect(parseAll(codexParser, failed, { code: 1 })).toEqual([
      { type: 'error', message: 'stream disconnected' },
      { type: 'result', ok: false, stop: 'error', text: 'Quota exceeded.' },
    ]);
    const unauthorised = line({ type: 'error', message: 'Not signed in. Run codex login.' });
    expect(parseAll(codexParser, unauthorised, { code: 1 }).at(-1)).toEqual({
      type: 'result',
      ok: false,
      stop: 'error',
      text: 'Not signed in. Run codex login.',
    });
    expect(parseAll(codexParser, '', { code: 2, stderr: 'error: unexpected argument' })).toEqual([
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: 'Codex stopped with exit code 2. error: unexpected argument',
      },
    ]);
  });

  it('hides a secret in what it shows', () => {
    const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
    const stream = line({
      type: 'item.started',
      item: {
        id: 'i1',
        type: 'command_execution',
        command: `GH_TOKEN=${token} gh pr list`,
        status: 'in_progress',
      },
    });
    expect(JSON.stringify(parseAll(codexParser, stream))).not.toContain(token);
  });
});

describe('the command for codex', () => {
  const mcp = [
    '-c',
    'mcp_servers.clara.command="/usr/local/bin/node"',
    '-c',
    'mcp_servers.clara.args=["/opt/clara/dist/cli.js","mcp"]',
    '-c',
    'mcp_servers.clara.env={"CLARA_ACTOR"="agent:codex","CLARA_RUN"="01J0000000000000000000000A"}',
  ];

  it('starts a guarded run in the worktree, able to commit, with the whole prompt on stdin', () => {
    const request = agentRequest();
    const spec = codexAdapter().start(request);
    expect(spec.command).toBe('codex');
    expect(spec.args).toEqual([
      'exec',
      '--json',
      '-C',
      WORKTREE,
      '--sandbox',
      'workspace-write',
      ...(request.commitFolders ?? []).flatMap((folder) => ['--add-dir', folder]),
      ...mcp,
      '-',
    ]);
    expect(spec.cwd).toBe(WORKTREE);
    expect(spec.stdin).toBe(`${request.instructions}\n\n---\n\nWork on CLA-12.`);
    expect(spec.env).toEqual(request.env);
    expect(spec.files).toEqual([]);
  });

  it('continues a session with only the new message', () => {
    const spec = codexAdapter().resume(
      agentRequest({ prompt: 'The check failed.', model: 'gpt-5-codex' }),
      'th-1',
    );
    expect(spec.args.slice(-3)).toEqual(['resume', 'th-1', '-']);
    expect(spec.args).toEqual(expect.arrayContaining(['-m', 'gpt-5-codex']));
    expect(spec.stdin).toBe('The check failed.');
  });

  it('holds each profile with Codex’s own sandbox', () => {
    const args = (permissions: 'guarded' | 'auto' | 'open' | 'read-only') =>
      codexAdapter().start(agentRequest({ permissions, openConsent: true })).args;
    expect(args('read-only')).toEqual(expect.arrayContaining(['--sandbox', 'read-only']));
    expect(args('read-only')).not.toContain('--add-dir');
    expect(args('auto')).toEqual(expect.arrayContaining(['--approve-for-me', '--add-dir']));
    expect(args('auto')).not.toContain('--sandbox');
    expect(args('open')).toContain('--dangerously-bypass-approvals-and-sandbox');
    for (const permissions of ['guarded', 'auto', 'open', 'read-only'] as const) {
      expect(args(permissions)).toEqual(expect.arrayContaining([...CODEX_SANDBOX[permissions]]));
      // Never a flag that trusts the folder for Codex, which would load its `.codex/` unasked.
      expect(args(permissions)).not.toContain('--trust');
    }
  });

  it('refuses to build an open run without this machine’s consent', () => {
    expect(() => codexAdapter().start(agentRequest({ permissions: 'open' }))).toThrow(/consent/);
    expect(() => codexAdapter().resume(agentRequest({ permissions: 'open' }), SESSION)).toThrow(
      /consent/,
    );
  });

  it('is labelled experimental and asks the repository’s .codex/ to be trusted', () => {
    const adapter = codexAdapter();
    expect(adapter.experimental).toBe(true);
    expect(adapter.projectFiles).toEqual(['.codex/']);
    expect(adapter.capabilities).toMatchObject({ mcp: true, resume: true, approvalBridge: false });
  });

  it('finds Codex by its version, and is not installed when it does not answer', async () => {
    const found = probeTable({ 'codex --version': { code: 0, stdout: 'codex-cli 0.48.1\n' } });
    expect(await codexAdapter({ probe: found.probe }).detect({})).toEqual({
      installed: true,
      version: '0.48.1',
    });
    expect(found.asked).toEqual(['codex --version']);
    const missing = probeTable({});
    expect(await codexAdapter({ probe: missing.probe }).detect({})).toEqual({ installed: false });
  });
});
