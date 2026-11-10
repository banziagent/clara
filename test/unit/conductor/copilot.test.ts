/**
 * The Copilot CLI adapter, from GitHub's documentation (docs/VERIFIED.md, part 2, section 6): the
 * command it builds for each profile, Clara's MCP server for the session, and what it reads from
 * `--silent` text. The adapter has never run the CLI.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COPILOT_DENIED,
  copilotAdapter,
  copilotAllowed,
  copilotMcp,
  copilotParser,
} from '../../../library/conductor/adapters/copilot.js';
import {
  agentRequest,
  parseAll,
  probeTable,
  SCRATCH,
  SESSION,
  WORKTREE,
} from '../../helpers/adapters.js';

/** The value after a flag. */
const valueAfter = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe('reading copilot --silent', () => {
  it('shows each line it says, and ends with what it said', () => {
    const stream = 'Fixed the refresh.\n\nTests pass: 42 of 42.\n';
    expect(parseAll(copilotParser, stream, { code: 0 })).toEqual([
      { type: 'text', text: 'Fixed the refresh.' },
      { type: 'text', text: 'Tests pass: 42 of 42.' },
      { type: 'result', ok: true, text: 'Fixed the refresh.\nTests pass: 42 of 42.' },
    ]);
  });

  it('ends with an error and its errors on a failed exit', () => {
    expect(
      parseAll(copilotParser, '', { code: 1, stderr: 'No authentication information found.' }),
    ).toEqual([
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: 'Copilot CLI stopped with exit code 1. No authentication information found.',
      },
    ]);
  });

  it('hides a secret in what it shows', () => {
    const token = `github_pat_${'a1B2c3D4e5'.repeat(8)}`;
    const events = parseAll(copilotParser, `I used ${token} to call the API.`, { code: 0 });
    expect(JSON.stringify(events)).not.toContain(token);
  });
});

describe('the command for copilot', () => {
  it('starts a session Clara named, in the worktree, with the prompt on stdin and Clara’s tools', () => {
    const request = agentRequest({ model: 'claude-sonnet-5-5' });
    const spec = copilotAdapter().start(request);
    const mcp = join(SCRATCH, 'copilot-mcp.json');
    expect(spec.command).toBe('copilot');
    expect(spec.args).toEqual([
      '-C',
      WORKTREE,
      '--session-id',
      SESSION,
      '--silent',
      '--no-ask-user',
      '--no-auto-update',
      `--additional-mcp-config=@${mcp}`,
      '--allow-tool',
      copilotAllowed(request).join(', '),
      '--deny-tool',
      COPILOT_DENIED.join(', '),
      '--model',
      'claude-sonnet-5-5',
    ]);
    expect(spec.cwd).toBe(WORKTREE);
    expect(spec.stdin).toBe(`${request.instructions}\n\n---\n\nWork on CLA-12.`);
    expect(spec.files).toEqual([{ path: mcp, content: copilotMcp(request) }]);
    expect(JSON.parse(copilotMcp(request))).toEqual({
      mcpServers: {
        clara: {
          type: 'local',
          command: '/usr/local/bin/node',
          args: ['/opt/clara/dist/cli.js', 'mcp'],
          env: request.mcp.env,
          tools: ['*'],
        },
      },
    });
    // Never a flag that loads the repository's own MCP servers without asking.
    expect(spec.args.join(' ')).not.toContain('--trust-folder');
  });

  it('continues the same session with the new message alone', () => {
    const spec = copilotAdapter().resume(
      agentRequest({ prompt: 'The checks failed.' }),
      'b3c0d7e2-0000-4000-8000-000000000001',
    );
    expect(valueAfter(spec.args, '--session-id')).toBe('b3c0d7e2-0000-4000-8000-000000000001');
    expect(spec.stdin).toBe('The checks failed.');
  });

  it('allows a guarded run to write, commit and run its checks, and a read-only one to read', () => {
    expect(copilotAllowed(agentRequest())).toEqual([
      'clara',
      'shell(git status:*)',
      'shell(git ls-files:*)',
      'shell(git rev-parse:*)',
      // These take --output, which writes any file, and Copilot's patterns cannot refuse it
      // within a command: they are allowed only with no arguments.
      'shell(git diff)',
      'shell(git log)',
      'shell(git show)',
      'shell(git blame)',
      'write',
      'shell(git add:*)',
      'shell(git commit:*)',
      'shell(npm test)',
      'shell(npm ci && npm run build)',
      'shell(npm ci)',
      'shell(npm run build)',
    ]);
    const readOnly = copilotAllowed(agentRequest({ permissions: 'read-only' }));
    expect(readOnly).not.toContain('write');
    expect(readOnly).not.toContain('shell(git commit:*)');
    // The diff a reviewer is told to read, exactly, as `git diff` takes no arguments here.
    const reviewer = copilotAllowed(
      agentRequest({ permissions: 'read-only', reads: ['git diff main...clara/APP-1-x'] }),
    );
    expect(reviewer).toContain('shell(git diff main...clara/APP-1-x)');
    expect(reviewer).not.toContain('shell(git diff:*)');
    // A command Copilot's list cannot hold is left out, and so refused.
    expect(copilotAllowed(agentRequest({ commands: ['node -e "f(1, 2)"'] }))).not.toContain(
      'shell(node -e "f(1, 2)")',
    );
  });

  it('refuses pushing in every profile, and builds an open run only with consent', () => {
    for (const permissions of ['guarded', 'auto', 'read-only'] as const) {
      const args = copilotAdapter().start(agentRequest({ permissions })).args;
      expect(valueAfter(args, '--deny-tool')).toContain('shell(git push:*)');
      expect(args.includes('--assisted-approval')).toBe(permissions === 'auto');
    }
    expect(() => copilotAdapter().start(agentRequest({ permissions: 'open' }))).toThrow(/consent/);
    const open = copilotAdapter().start(
      agentRequest({ permissions: 'open', openConsent: true }),
    ).args;
    expect(open).toContain('--allow-all');
    expect(open).not.toContain('--allow-tool');
    expect(valueAfter(open, '--deny-tool')).toContain('shell(git push:*)');
  });

  it('is labelled experimental, has Clara’s tools, and asks its MCP files and skills to be trusted', async () => {
    const adapter = copilotAdapter();
    expect(adapter.experimental).toBe(true);
    expect(adapter.capabilities).toMatchObject({ mcp: true, resume: true, usage: false });
    expect(adapter.projectFiles).toEqual([
      '.mcp.json',
      '.github/mcp.json',
      '.github/skills/',
      '.agents/skills/',
      '.claude/skills/',
    ]);
    const { probe } = probeTable({
      'copilot --version': { code: 0, stdout: 'GitHub Copilot CLI 1.0.112.\n' },
    });
    expect(await copilotAdapter({ probe }).detect({})).toEqual({
      installed: true,
      version: '1.0.112',
    });
  });
});
