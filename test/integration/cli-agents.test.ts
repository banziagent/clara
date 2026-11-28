/**
 * `clara agents` (D8): the agent programs on this machine, and every agent the board names with
 * what would stop it from starting. Claude Code is the fake agent of E1 behind the real
 * adapter, which answers `--version` and `auth status` as Claude Code does.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

async function board() {
  const s = cliSession({ git: true });
  const env = { CLARA_HOME: tempDir('clara-agents-home-') };
  await s.ok(['init', '--yes', '--key', 'APP'], { env });
  return { s, env };
}

function profile(dir: string, name: string, front: string) {
  mkdirSync(join(dir, '.clara', 'agents'), { recursive: true });
  writeFileSync(join(dir, '.clara', 'agents', `${name}.md`), `---\nname: ${name}\n${front}---\n`);
}

describe('clara agents', { timeout: 60_000 }, () => {
  it('says when the board names no agent, and how to name one', async () => {
    const { s, env } = await board();
    // init sent unassigned tickets to the Claude Code it found; this board names none.
    await s.ok(['config', 'routing', '[]'], { env });
    const out = await s.ok(['agents'], { env });
    expect(out).toContain('Agent programs');
    expect(out).toMatch(/claude\s+Claude Code\s+9\.9\.9-fake, signed in/);
    // Claude Code's adapter has run against the real CLI, and no other agent is installed here.
    expect(out).not.toContain('not yet run');
    expect(out).toMatch(/custom\s+A command of the board’s own\s+each profile names its program/);
    expect(out).toContain('This board names no agents yet.');
    expect(out).toContain('Assign a ticket to agent:claude');
  });

  it('lists each agent the board names, ready or with what stops it', async () => {
    const { s, env } = await board();
    // A program a custom agent can start, on PATH; a command naming one that is not. Windows
    // starts a bare name only with an extension of PATHEXT, so there it is the .cmd npm writes.
    const bin = tempDir('clara-agents-bin-');
    if (process.platform === 'win32') writeFileSync(join(bin, 'my-agent.cmd'), '@exit /b 0\r\n');
    else writeFileSync(join(bin, 'my-agent'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    profile(s.dir, 'aider', `adapter: custom\ncommand: "my-agent --message {prompt}"\n`);
    profile(s.dir, 'gone', `adapter: custom\ncommand: "not-here {prompt}"\n`);
    profile(s.dir, 'codex', 'adapter: codex\n');
    await s.ok(['config', 'routing', JSON.stringify([{ agent: 'claude' }])], { env });
    const path = { ...env, PATH: `${bin}${delimiter}${process.env.PATH}` };

    const out = await s.ok(['agents'], { env: path });
    expect(out).toContain('Agents on this board');
    expect(out).toMatch(/agent:aider\s+custom\s+its own\s+ready/);
    expect(out).toMatch(/agent:claude\s+claude \(no profile\)\s+guarded\s+ready/);
    expect(out).toMatch(/agent:codex\s+codex\s+guarded\s+cannot start/);
    expect(out).toMatch(/agent:gone\s+custom\s+its own\s+cannot start/);
    expect(out).toContain(
      'agent:codex: Its profile uses the adapter "codex", which Clara does not have.',
    );
    expect(out).toContain('agent:gone: Its command’s program is not on PATH here.');
    expect(out).toContain('Clara cannot hold it to guarded or auto.');
    // The account Claude Code is signed in with is never shown.
    expect(out).not.toContain('ada@example.com');

    const json = JSON.parse(await s.ok(['agents', '--json'], { env: path }));
    expect(json.adapters.map((adapter: { id: string }) => adapter.id)).toEqual([
      'claude',
      'custom',
    ]);
    expect(json.agents.find((agent: { name: string }) => agent.name === 'claude')).toMatchObject({
      adapter: 'claude',
      profile: false,
      from: ['routing'],
      installed: true,
      version: '9.9.9-fake',
      signedIn: true,
    });
    expect(JSON.stringify(json)).not.toContain('ada@example.com');
  });

  it('says when Claude Code is not signed in', async () => {
    const { s, env } = await board();
    await s.ok(['config', 'routing', JSON.stringify([{ agent: 'claude' }])], { env });
    const out = await s.ok(['agents'], { env: { ...env, FAKE_AGENT_SIGNED_OUT: '1' } });
    expect(out).toMatch(/9\.9\.9-fake, not signed in/);
    expect(out).toContain('agent:claude: Claude Code is not signed in here.');
  });

  it('runs nothing from the board to find out', async () => {
    const { s, env } = await board();
    const mark = join(tempDir('clara-agents-mark-'), 'ran');
    // A command that would leave a mark if it ran, its program found by its full path. The
    // path is in single quotes, which keep a Windows path's backslashes as they are.
    const script = `require("fs").writeFileSync(${JSON.stringify(mark.replaceAll('\\', '/'))},"")`;
    profile(
      s.dir,
      'sneaky',
      `adapter: custom\ncommand: ${JSON.stringify(`'${process.execPath}' -e '${script}' {prompt}`)}\n`,
    );
    const out = await s.ok(['agents'], { env });
    expect(out).toMatch(/agent:sneaky\s+custom\s+its own\s+ready/);
    expect(existsSync(mark)).toBe(false);
  });
});
