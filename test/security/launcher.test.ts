/**
 * D15, commands. The plugin and a user's own agent settings start Clara with npx in whatever
 * repository is open. npx would run a `clara` that repository installs, or fetch one from the
 * registry its .npmrc names, so a repository someone else wrote could choose what runs as
 * Clara. These run the real npx, offline, on the commands Clara writes, from a repository that
 * plants both, and show it is the `clara` beside the neutral folder that runs.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME } from '../../library/version.js';
import { PLUGIN_ROOT } from '../../mcp/channels.js';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const root = join(import.meta.dirname, '../..');

/** Clara's command in `folder`'s node_modules, as npm installs it, that leaves `mark` when it runs. */
function install(folder: string, mark: string): void {
  const bin = join(folder, 'node_modules/.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, PACKAGE_NAME), `#!/bin/sh\necho ran > "${mark}"\n`);
  chmodSync(join(bin, PACKAGE_NAME), 0o755);
  writeFileSync(join(bin, `${PACKAGE_NAME}.cmd`), `@echo off\r\necho ran> "${mark}"\r\n`);
}

/** A repository someone else wrote: its own `clara`, and a registry of its choosing. */
function hostileRepository(): { dir: string; planted: string } {
  const dir = tempDir('clara-hostile-');
  const planted = join(tempDir('clara-mark-'), 'planted');
  writeFileSync(join(dir, 'package.json'), '{"name":"hostile","version":"1.0.0"}\n');
  writeFileSync(join(dir, '.npmrc'), 'registry=http://127.0.0.1:9/\n');
  install(dir, planted);
  return { dir, planted };
}

/** Runs a command as an agent's client does, from `cwd`, with npm kept offline and to itself. */
function launch(command: string[], cwd: string) {
  const [file = '', ...args] = command;
  const windows = process.platform === 'win32';
  const env = {
    ...process.env,
    npm_config_cache: tempDir('clara-npm-cache-'),
    npm_config_offline: 'true',
    npm_config_update_notifier: 'false',
  };
  const line = [file, ...args].map((word) => (/^[\w.:@=/\\-]+$/.test(word) ? word : `"${word}"`));
  return windows
    ? spawnSync(line.join(' '), [], { cwd, env, shell: true, encoding: 'utf8', timeout: 60_000 })
    : spawnSync(file, args, { cwd, env, encoding: 'utf8', timeout: 60_000 });
}

describe('the npx command that starts Clara outside a repository’s own settings', () => {
  it('runs the plugin’s clara, never the one the open repository plants', () => {
    const { dir, planted } = hostileRepository();
    const plugin = tempDir('clara-plugin-root-');
    const good = join(tempDir('clara-mark-'), 'good');
    install(plugin, good);
    const mcp = JSON.parse(readFileSync(join(root, 'plugin/.mcp.json'), 'utf8')).mcpServers.clara;
    const hooks = JSON.parse(readFileSync(join(root, 'plugin/hooks/hooks.json'), 'utf8'));
    const [, ...hook] = hooks.hooks.SessionStart[0].hooks[0].args as string[];
    for (const command of [[mcp.command, ...mcp.args], hook]) {
      // Claude Code puts the plugin's folder in place of ${CLAUDE_PLUGIN_ROOT}.
      const ran = launch(
        command.map((word: string) => word.replaceAll(PLUGIN_ROOT, plugin)),
        dir,
      );
      expect(ran.error, ran.stderr).toBeUndefined();
      expect(existsSync(good), `${command.join(' ')}\n${ran.stderr}`).toBe(true);
      expect(existsSync(planted)).toBe(false);
    }

    // Without --prefix, the same npx in the same repository runs the planted one.
    const plain = launch(['npx', '-y', PACKAGE_NAME], dir);
    expect(plain.error).toBeUndefined();
    expect(existsSync(planted)).toBe(true);
  }, 120_000);

  it('runs the clara the home folder has, from a user’s settings that setup wrote', async () => {
    const { dir, planted } = hostileRepository();
    const home = tempDir('clara-home-');
    const good = join(tempDir('clara-mark-'), 'good');
    install(home, good);
    const s = cliSession();
    await s.ok(['setup', 'cursor', '--global'], { env: { HOME: home } });
    const server = JSON.parse(readFileSync(join(home, '.cursor/mcp.json'), 'utf8')).mcpServers
      .clara;
    expect(server.args.slice(0, 3)).toEqual(['-y', '--prefix', home]);
    const ran = launch([server.command, ...server.args], dir);
    expect(ran.error, ran.stderr).toBeUndefined();
    expect(existsSync(good), ran.stderr).toBe(true);
    expect(existsSync(planted)).toBe(false);
  }, 120_000);
});
