/**
 * What `clara agents` reports: each adapter's program as its probe found it, and every agent
 * the board names, from wherever it names it, with what would stop it from starting here.
 */
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Detection } from '../../../library/conductor/adapter.js';
import { claudeAdapter } from '../../../library/conductor/adapters/claude.js';
import { customAdapter } from '../../../library/conductor/adapters/custom.js';
import { agentsReport } from '../../../library/conductor/agents.js';
import { detectOnce } from '../../../library/conductor/dispatch.js';
import type { AgentProfile, Config } from '../../../library/model/types.js';
import { byId, makeConfig, makeTicket } from '../../helpers/factory.js';
import { tempDir } from '../../helpers/tmp.js';

/** Claude Code's adapter, with its probe answering as `found` says, counting its calls. */
function claude(found: Detection) {
  const asked: string[][] = [];
  const adapter = claudeAdapter({
    probe: async (_command, args) => {
      asked.push([...args]);
      if (!found.installed) return undefined;
      if (args[0] === '--version') return { code: 0, stdout: `${found.version} (Claude Code)\n` };
      return {
        code: 0,
        stdout: JSON.stringify({ loggedIn: found.signedIn, email: 'ada@example.com' }),
      };
    },
  });
  return { adapter, asked };
}

function profile(name: string, change: Partial<AgentProfile> = {}): AgentProfile {
  return {
    name,
    adapter: 'claude',
    model: null,
    runtime: 'local',
    max_parallel: 1,
    permissions: 'guarded',
    body: '',
    ...change,
  };
}

function board(agents: AgentProfile[], config: Partial<Config> = {}, assignees: string[] = []) {
  return {
    agents: new Map(agents.map((agent) => [agent.name, agent])),
    config: makeConfig(config),
    tickets: byId(
      assignees.map((assignee, index) => makeTicket({ id: `GEN-${index + 1}`, assignee })),
    ),
  };
}

/**
 * A folder on PATH holding a program called `my-agent`: a shell script, or on Windows the
 * `.cmd` that Windows starts for a bare name, as npm installs one.
 */
function onPath(): Record<string, string> {
  const dir = tempDir('clara-agents-');
  if (process.platform === 'win32') {
    writeFileSync(join(dir, 'my-agent.cmd'), '@exit /b 0\r\n');
  } else {
    const program = join(dir, 'my-agent');
    writeFileSync(program, '#!/bin/sh\nexit 0\n');
    chmodSync(program, 0o755);
  }
  return { PATH: dir };
}

describe('the agents report', () => {
  it('reports each program once, as its probe found it, and never the account', async () => {
    const { adapter, asked } = claude({ installed: true, version: '2.1.327', signedIn: true });
    const report = await agentsReport(
      board([profile('claude'), profile('opus', { model: 'opus' })]),
      [adapter, customAdapter()],
      {},
    );
    expect(report.adapters).toEqual([
      {
        id: 'claude',
        title: 'Claude Code',
        experimental: false,
        capabilities: expect.objectContaining({ permissions: true, mcp: true }),
        detection: { installed: true, version: '2.1.327', signedIn: true },
      },
      {
        id: 'custom',
        title: 'A command of the board’s own',
        experimental: false,
        capabilities: expect.objectContaining({ permissions: false, mcp: false }),
        detection: null,
      },
    ]);
    // Two agents on one program: one version check and one sign-in check.
    expect(asked).toEqual([['--version'], ['auth', 'status', '--json']]);
    expect(report.agents.map((agent) => [agent.name, agent.problem])).toEqual([
      ['claude', undefined],
      ['opus', undefined],
    ]);
    expect(report.agents[1]).toMatchObject({ model: 'opus', version: '2.1.327', signedIn: true });
    expect(JSON.stringify(report)).not.toContain('ada@example.com');
  });

  it('names every agent the board names, and where, by name', async () => {
    const { adapter } = claude({ installed: true, version: '2.1.327', signedIn: true });
    const report = await agentsReport(
      board(
        [profile('writer', { adapter: 'claude-code', permissions: 'auto', max_parallel: 3 })],
        {
          routing: [{ agent: 'writer' }, { agent: 'claude' }],
          review: { ...makeConfig().review, reviewer: 'claude' },
        },
        ['agent:writer', 'agent:ghost', 'sherwin'],
      ),
      [adapter],
      {},
    );
    expect(report.agents).toEqual([
      {
        name: 'claude',
        adapter: 'claude',
        profile: false,
        from: ['routing', 'reviewer'],
        model: null,
        permissions: 'guarded',
        runtime: 'local',
        max_parallel: 1,
        installed: true,
        version: '2.1.327',
        signedIn: true,
      },
      {
        name: 'ghost',
        adapter: 'ghost',
        profile: false,
        from: ['assignee'],
        model: null,
        permissions: 'guarded',
        runtime: 'local',
        max_parallel: 1,
        installed: false,
        problem: 'It has no profile. Add .clara/agents/ghost.md with its adapter.',
      },
      {
        name: 'writer',
        // The alias FORMAT's example uses is Claude Code's adapter.
        adapter: 'claude',
        profile: true,
        from: ['profile', 'routing', 'assignee'],
        model: null,
        permissions: 'auto',
        runtime: 'local',
        max_parallel: 3,
        installed: true,
        version: '2.1.327',
        signedIn: true,
      },
    ]);
  });

  it('says what stops an agent: no program, no sign-in, an adapter Clara lacks, the open profile', async () => {
    const missing = claude({ installed: false });
    const out = await agentsReport(
      board([profile('claude'), profile('codex', { adapter: 'codex' })]),
      [missing.adapter],
      {},
    );
    expect(out.adapters[0]?.detection).toEqual({ installed: false });
    expect(out.agents.map((agent) => agent.problem)).toEqual([
      'Claude Code is not installed here.',
      'Its profile uses the adapter "codex", which Clara does not have.',
    ]);

    const signedOut = claude({ installed: true, version: '2.1.327', signedIn: false });
    const open = await agentsReport(
      board([profile('claude'), profile('wild', { permissions: 'open' })]),
      [signedOut.adapter],
      {},
    );
    expect(open.agents.map((agent) => agent.problem)).toEqual([
      'Claude Code is not signed in here.',
      'It uses the open profile, which this version of Clara does not start.',
    ]);
  });

  it('looks for a custom agent’s program on PATH, and never runs its command', async () => {
    const env = onPath();
    const report = await agentsReport(
      board(
        [
          profile('mine', { adapter: 'custom', command: 'my-agent --message {prompt}' }),
          profile('gone', { adapter: 'custom', command: 'not-here {prompt}' }),
          profile('typo', { adapter: 'custom', command: 'my-agent {promt}' }),
          profile('bare', { adapter: 'custom' }),
        ],
        // An agent named after the custom adapter has no command, so it needs a profile.
        { routing: [{ agent: 'custom' }] },
      ),
      [customAdapter()],
      env,
    );
    expect(
      report.agents.map((agent) => [agent.name, agent.installed, agent.problem ?? 'ready']),
    ).toEqual([
      [
        'bare',
        false,
        'A custom agent needs a `command` in its profile, such as `aider --yes --message {prompt}`.',
      ],
      ['custom', false, 'It has no profile. Add .clara/agents/custom.md with its adapter.'],
      ['gone', false, 'Its command’s program is not on PATH here.'],
      ['mine', true, 'ready'],
      [
        'typo',
        false,
        'The command uses {promt}, which Clara does not fill. It fills {prompt}, {prompt_file}, {ticket}, {model}.',
      ],
    ]);
    expect(report.agents.find((agent) => agent.name === 'mine')?.command).toBe(
      'my-agent --message {prompt}',
    );
  });

  it('reports an empty board as having no agents', async () => {
    const { adapter } = claude({ installed: true, version: '2.1.327', signedIn: true });
    expect((await agentsReport(board([]), [adapter], {})).agents).toEqual([]);
  });
});

describe('the probe a work loop runs once', () => {
  it('asks each program once, and each custom command once', async () => {
    const { adapter, asked } = claude({ installed: true, version: '2.1.327', signedIn: true });
    const detect = detectOnce({});
    const [one, two] = await Promise.all([
      detect(adapter, profile('alpha')),
      detect(adapter, profile('beta', { model: 'opus' })),
    ]);
    expect(one).toEqual({ installed: true, version: '2.1.327', signedIn: true });
    expect(two).toBe(one);
    expect(asked).toHaveLength(2);

    const custom = customAdapter();
    const env = onPath();
    const here = detectOnce(env);
    const mine = profile('mine', { adapter: 'custom', command: 'my-agent {prompt}' });
    const gone = profile('gone', { adapter: 'custom', command: 'not-here {prompt}' });
    expect(await here(custom, mine)).toEqual({ installed: true });
    expect(await here(custom, gone)).toEqual({ installed: false });
  });
});
