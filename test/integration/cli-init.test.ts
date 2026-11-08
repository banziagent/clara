/**
 * `clara init` in a project that already has scripts and a lockfile: what it proposes, what
 * it asks at a terminal, and what it writes (SPEC D4: "proposes checks and setup commands from
 * the project's scripts").
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';

function nodeProject(dir: string): void {
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'shop', scripts: { lint: 'biome check .', test: 'vitest run' } }),
  );
  writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3}\n');
}

const config = (dir: string) =>
  JSON.parse(readFileSync(join(dir, '.clara', 'config.json'), 'utf8')) as {
    key: string;
    name: string;
    checks: { name: string; run: string }[];
    conductor: { setup: string[] };
  };

describe('clara init', () => {
  it('takes the checks and setup it finds with --yes, and says what it took', async () => {
    const s = cliSession({ git: true });
    nodeProject(s.dir);
    const out = await s.ok(['init', '--yes', '--key', 'SHOP']);
    expect(out).toMatch(/Checks\s+lint \(npm run lint\), test \(npm test\)/);
    expect(out).toMatch(/Setup\s+npm ci/);
    expect(s.asked).toEqual([]);
    const written = config(s.dir);
    expect(written.checks).toMatchObject([
      { name: 'lint', run: 'npm run lint' },
      { name: 'test', run: 'npm test' },
    ]);
    expect(written.conductor.setup).toEqual(['npm ci']);
  });

  it('asks at a terminal, and keeps the setup commands only if they are wanted', async () => {
    const s = cliSession({ git: true });
    nodeProject(s.dir);
    // Name and prefix taken as proposed, the checks kept, the setup turned down.
    s.answers.push('', 'SHOP', 'y', 'n');
    const out = await s.ok(['init'], { tty: true, env: { NO_COLOR: '1' } });
    expect(s.asked).toEqual([
      expect.stringContaining('Project name'),
      expect.stringContaining('Ticket prefix'),
      'Use these checks? [Y/n] ',
      'Use these setup commands? [Y/n] ',
    ]);
    expect(out).toContain('Setup commands, run first in the worktree of each agent run:\n  npm ci');
    expect(out).toMatch(/Setup\s+none\. Add them later with clara config conductor\.setup/);
    const written = config(s.dir);
    expect(written.key).toBe('SHOP');
    expect(written.checks.map((check) => check.name)).toEqual(['lint', 'test']);
    expect(written.conductor.setup).toEqual([]);
  });

  it('asks nothing about setup when there is no lockfile to install from', async () => {
    const s = cliSession({ git: true });
    writeFileSync(join(s.dir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest' } }));
    s.answers.push('', 'SHOP', '');
    await s.ok(['init'], { tty: true });
    expect(s.asked).not.toContain('Use these setup commands? [Y/n] ');
    expect(config(s.dir).conductor.setup).toEqual([]);
  });

  it('puts the setup in its JSON, and the trust prompt shows it before a run would', async () => {
    const s = cliSession({ git: true });
    nodeProject(s.dir);
    const json = JSON.parse(await s.ok(['init', '--yes', '--key', 'SHOP', '--json']));
    expect(json.config.conductor.setup).toEqual(['npm ci']);
    expect(await s.ok(['trust'])).toContain('npm ci');
  });
});
