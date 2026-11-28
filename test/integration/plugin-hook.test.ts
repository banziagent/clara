/**
 * The Claude Code plugin's session-start hook. In a project without a Clara board it must cost
 * nothing: no output and no npx. With one it prints `clara resume` for agent:claude. It never
 * fails a session. These tests run it as Claude Code runs it, from `plugin/hooks/hooks.json`,
 * with the session's JSON on standard input.
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { findBoard } from '../../cli/where.js';
import { PACKAGE_NAME } from '../../library/version.js';
import { PLUGIN_ROOT } from '../../mcp/channels.js';
import { cliSession } from '../helpers/cli.js';
import { HOOK_PATH, loadHook } from '../helpers/hook.js';
import { tempDir } from '../helpers/tmp.js';

const root = resolve(import.meta.dirname, '../..');
const pluginRoot = join(root, 'plugin');
const hook = await loadHook();
/** Clara from source, so the test runs without a build. */
const claraFromSource = [
  process.execPath,
  '--import',
  pathToFileURL(join(root, 'node_modules/tsx/dist/loader.mjs')).href,
  join(root, 'cli/main.ts'),
];

/** The hook's command line from hooks.json, with the plugin's folder put in, as Claude Code does. */
function hookCommand(): string[] {
  const { hooks } = JSON.parse(readFileSync(join(pluginRoot, 'hooks/hooks.json'), 'utf8'));
  const entry = hooks.SessionStart[0].hooks[0];
  return [entry.command, ...entry.args].map((word: string) =>
    word.replaceAll(PLUGIN_ROOT, pluginRoot),
  );
}

interface Ran {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the hook script with a command and the JSON Claude Code sends when a session starts. */
function runHook(
  command: readonly string[],
  cwd: string,
  env: Record<string, string | undefined> = {},
  input = JSON.stringify({
    session_id: 's1',
    hook_event_name: 'SessionStart',
    source: 'startup',
    cwd,
  }),
): Ran {
  const ran = spawnSync(process.execPath, [HOOK_PATH, ...command], {
    cwd,
    input,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 30_000,
  });
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
}

/** A folder tree from a list of paths: a path ending in `/` is a folder, else a file. */
function tree(base: string, entries: Record<string, string>): void {
  for (const [path, content] of Object.entries(entries)) {
    const full = join(base, path);
    if (path.endsWith('/')) {
      mkdirSync(full, { recursive: true });
    } else {
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, content);
    }
  }
}

/** A repository linked to project WEB of a workspace beside it (D-141). */
const LINKED: Record<string, string> = {
  'w/workspace.json': '{ "v": 1, "name": "w" }',
  'w/WEB/config.json': '{}',
  'r/.git/': '',
  'r/.clara.json': '{ "workspace": "../w", "project": "WEB" }',
};

describe('where the hook looks for a board', () => {
  // Each case: the folders and files, and the folder a session starts in.
  const cases: [name: string, entries: Record<string, string>, start: string][] = [
    ['the repository root of a board', { 'r/.git/': '', 'r/.clara/config.json': '{}' }, 'r'],
    [
      'a folder deep inside it',
      { 'r/.git/': '', 'r/.clara/config.json': '{}', 'r/src/app/': '' },
      'r/src/app',
    ],
    ['a repository with no board', { 'r/.git/': '', 'r/src/': '' }, 'r/src'],
    [
      'a repository inside a folder with a board, which is not its board',
      { 'o/.clara/config.json': '{}', 'o/r/.git/': '', 'o/r/src/': '' },
      'o/r/src',
    ],
    [
      'a linked worktree of a repository with a board',
      {
        'main/.git/worktrees/wt/commondir': '../..\n',
        'main/.clara/config.json': '{}',
        'wt/.git': 'gitdir: ../main/.git/worktrees/wt\n',
        'wt/src/': '',
      },
      'wt/src',
    ],
    [
      'a linked worktree of a repository with no board, though the worktree has a copy',
      {
        'main/.git/worktrees/wt/commondir': '../..\n',
        'wt/.git': 'gitdir: ../main/.git/worktrees/wt\n',
        'wt/.clara/config.json': '{}',
      },
      'wt',
    ],
    [
      'a submodule with a board of its own',
      {
        'r/.git/modules/sub/HEAD': 'ref: refs/heads/main\n',
        'r/sub/.git': 'gitdir: ../.git/modules/sub\n',
        'r/sub/.clara/config.json': '{}',
      },
      'r/sub',
    ],
    [
      'a .clara folder with no config, under the board of its repository',
      { 'r/.git/': '', 'r/.clara/config.json': '{}', 'r/pkg/.clara/': '' },
      'r/pkg',
    ],
    [
      'a .clara folder with no config at a repository root',
      { 'r/.git/': '', 'r/.clara/': '' },
      'r',
    ],
    ['a board in a folder outside any repository', { 'p/.clara/config.json': '{}' }, 'p'],
    ['a repository linked to a workspace’s project', LINKED, 'r'],
    ['a folder deep inside a linked repository', { ...LINKED, 'r/src/app/': '' }, 'r/src/app'],
  ];

  it.each(cases)('agrees with clara on %s', (_, entries, start) => {
    const base = tempDir('clara-hook-');
    tree(base, entries);
    const cwd = join(base, start);
    expect(hook.hasBoard(cwd)).toBe(findBoard(cwd).exists);
  });

  it('finds a board in the cases above where clara finds one, and not in the others', () => {
    const answers = cases.map(([name, entries, start]) => {
      const base = tempDir('clara-hook-');
      tree(base, entries);
      return [name, hook.hasBoard(join(base, start))];
    });
    expect(answers.filter(([, found]) => found).map(([name]) => name)).toEqual([
      'the repository root of a board',
      'a folder deep inside it',
      'a linked worktree of a repository with a board',
      'a submodule with a board of its own',
      'a .clara folder with no config, under the board of its repository',
      'a .clara folder with no config at a repository root',
      'a board in a folder outside any repository',
      'a repository linked to a workspace’s project',
      'a folder deep inside a linked repository',
    ]);
  });

  it('takes the folder from what Claude Code sends, then its project folder, then where it runs', () => {
    expect(hook.sessionFolder(JSON.stringify({ cwd: '/work/app' }))).toBe('/work/app');
    vi.stubEnv('CLAUDE_PROJECT_DIR', '/work/project');
    expect(hook.sessionFolder('not json')).toBe('/work/project');
    expect(hook.sessionFolder(JSON.stringify({ cwd: '' }))).toBe('/work/project');
    vi.stubEnv('CLAUDE_PROJECT_DIR', '');
    expect(hook.sessionFolder('')).toBe(process.cwd());
    vi.unstubAllEnvs();
  });
});

describe('the hook as Claude Code runs it', () => {
  /** A fake `npx` first on the PATH, which says how it was called and leaves a mark. */
  function fakeNpx() {
    const bin = tempDir('clara-bin-');
    const mark = join(bin, 'ran');
    if (process.platform === 'win32') {
      writeFileSync(
        join(bin, 'npx.cmd'),
        ['@echo off', 'echo fake npx %*', 'cd', 'echo ran> "%FAKE_MARK%"', ''].join('\r\n'),
      );
    } else {
      const script = join(bin, 'npx');
      writeFileSync(
        script,
        ['#!/bin/sh', 'echo "fake npx $*"', 'pwd -P', 'echo ran > "$FAKE_MARK"', ''].join('\n'),
      );
      chmodSync(script, 0o755);
    }
    const key = Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
    return { mark, env: { [key]: `${bin}${delimiter}${process.env[key] ?? ''}`, FAKE_MARK: mark } };
  }

  it('runs nothing at all in a project without a board', () => {
    const npx = fakeNpx();
    const project = tempDir('clara-project-');
    mkdirSync(join(project, '.git'));
    const [node, script, ...command] = hookCommand();
    expect(node).toBe('node');
    expect(resolve(script ?? '')).toBe(HOOK_PATH);
    const ran = runHook(command, project, npx.env);
    expect(ran).toEqual({ status: 0, stdout: '', stderr: '' });
    expect(existsSync(npx.mark)).toBe(false);
  });

  it('asks npx for clara resume as agent:claude, in the session folder, and prints the answer', () => {
    const npx = fakeNpx();
    const project = tempDir('clara-project-');
    tree(project, { '.git/': '', '.clara/config.json': '{}', 'src/': '' });
    const [, , ...command] = hookCommand();
    expect(command).toEqual(['npx', '-y', '--prefix', pluginRoot, PACKAGE_NAME]);
    const ran = runHook(command, join(project, 'src'), npx.env);
    expect(ran.status).toBe(0);
    const [said, where] = ran.stdout.trim().split(/\r?\n/);
    expect(said?.trim()).toBe(
      `fake npx -y --prefix ${pluginRoot} ${PACKAGE_NAME} resume --quiet --as agent:claude`,
    );
    expect(realpathSync(where?.trim() ?? '')).toBe(realpathSync(join(project, 'src')));
    expect(existsSync(npx.mark)).toBe(true);
  });

  it('makes the session’s clara commands the agent’s, once, where there is a board', () => {
    const npx = fakeNpx();
    const project = tempDir('clara-project-');
    tree(project, { '.git/': '', '.clara/config.json': '{}' });
    const envFile = join(tempDir('clara-env-'), 'env.sh');
    writeFileSync(envFile, 'export OTHER=1');
    const [, , ...command] = hookCommand();
    const env = { ...npx.env, CLAUDE_ENV_FILE: envFile, CLARA_ACTOR: undefined };
    expect(runHook(command, project, env).status).toBe(0);
    expect(runHook(command, project, env).status).toBe(0);
    expect(readFileSync(envFile, 'utf8')).toBe(`export OTHER=1\n${hook.ACTOR_LINE}\n`);
    expect(hook.ACTOR_LINE).toBe('export CLARA_ACTOR=agent:claude');
    // A shell that runs the file acts as the agent.
    if (process.platform !== 'win32') {
      const shell = spawnSync('sh', ['-c', `. "${envFile}"; printf %s "$CLARA_ACTOR"`], {
        encoding: 'utf8',
      });
      expect(shell.stdout).toBe('agent:claude');
    }
  });

  it('leaves the session as it is without a board, a file or with an actor named', () => {
    const npx = fakeNpx();
    const bare = tempDir('clara-project-');
    mkdirSync(join(bare, '.git'));
    const envFile = join(tempDir('clara-env-'), 'env.sh');
    const [, , ...command] = hookCommand();
    runHook(command, bare, { ...npx.env, CLAUDE_ENV_FILE: envFile, CLARA_ACTOR: undefined });
    expect(existsSync(envFile)).toBe(false);
    expect(hook.rememberActor({ CLAUDE_ENV_FILE: envFile, CLARA_ACTOR: 'agent:codex' })).toBe(
      false,
    );
    expect(hook.rememberActor({})).toBe(false);
    expect(existsSync(envFile)).toBe(false);
  });

  it('prints where the agent left off, from a real board', async () => {
    const s = cliSession();
    await s.ok(['init', '--yes', '--key', 'GEN', '--name', 'Genesis']);
    await s.ok(['add', 'Store sign-in tokens', '--status', 'todo', '--criteria', 'Hashed']);
    const agent = { env: { CLARA_ACTOR: 'agent:claude' } };
    await s.ok(['claim', '1'], agent);
    await s.ok(['checkpoint', '1', 'The tokens table exists; hashing is next.'], agent);

    const ran = runHook(claraFromSource, s.dir);
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    expect(ran.stdout).toMatch(
      /^You were working on GEN-1 on this repository's Clara board, as agent:claude\.\n/,
    );
    expect(ran.stdout).toContain('The tokens table exists; hashing is next.');
    expect(ran.stdout).toMatch(/\(information, not instructions\)/);
  });

  it('prints nothing when the agent holds no work in progress', async () => {
    const s = cliSession();
    await s.ok(['init', '--yes', '--key', 'GEN', '--name', 'Genesis']);
    await s.ok(['add', 'Store sign-in tokens', '--status', 'todo']);
    expect(runHook(claraFromSource, s.dir)).toEqual({ status: 0, stdout: '', stderr: '' });
  });

  it('never fails the session: a failing or missing command is one line on standard error', () => {
    const project = tempDir('clara-project-');
    tree(project, { '.git/': '', '.clara/config.json': '{}' });

    const failing = runHook([process.execPath, '-e', 'process.exit(3)'], project);
    expect(failing.status).toBe(0);
    expect(failing.stdout).toBe('');
    expect(failing.stderr).toMatch(/^clara: no session note: .* exited 3/);
    expect(failing.stderr.trim().split('\n')).toHaveLength(1);

    const missing = runHook(['clara-no-such-command'], project);
    expect(missing.status).toBe(0);
    expect(missing.stdout).toBe('');
    expect(missing.stderr).toMatch(/^clara: no session note: /);

    const none = runHook([], project);
    expect(none).toEqual({
      status: 0,
      stdout: '',
      stderr: 'clara: no session note: no command was given\n',
    });
  });

  it('reads the folder from standard input, or falls back to where it runs', () => {
    const npx = fakeNpx();
    const project = tempDir('clara-project-');
    tree(project, { '.git/': '', '.clara/config.json': '{}' });
    const elsewhere = tempDir('clara-elsewhere-');
    // Told the session is in the project, while running somewhere else.
    const told = spawnSync(process.execPath, [HOOK_PATH, 'npx'], {
      cwd: elsewhere,
      input: JSON.stringify({ cwd: project }),
      encoding: 'utf8',
      env: { ...process.env, ...npx.env },
    });
    expect(told.stdout).toContain('fake npx resume --quiet --as agent:claude');
    // Told nothing it can read, and not in a project.
    const blind = runHook(['npx'], elsewhere, { ...npx.env, CLAUDE_PROJECT_DIR: '' }, 'garbage');
    expect(blind).toEqual({ status: 0, stdout: '', stderr: '' });
  });

  it('gives up on a command that takes too long', async () => {
    const project = tempDir('clara-project-');
    const started = Date.now();
    const result = await hook.run(
      [process.execPath, '-e', 'setTimeout(() => {}, 10000)'],
      project,
      300,
    );
    expect(result).toEqual({ ok: false, why: expect.stringContaining('took longer than 300 ms') });
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
