/**
 * `clara hooks install` and `clara hooks remove` (D12, D-130) in real repositories: git runs
 * the hooks on real commits and merges. A `clara` in the project's node_modules is the one the
 * hooks find, as an install puts it there: Clara itself from source, or a stand-in that writes
 * down how it was called.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HOOK_ARGS, HOOK_COMMAND, HOOK_MARK, HOOKS, hookScript } from '../../cli/hooks.js';
import { claraFromSource } from '../helpers/agents.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const HOOKS_DIR = join('.git', 'hooks');

function git(dir: string, args: readonly string[], env: Record<string, string> = {}): string {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
}

const quote = (text: string) => `"${text.replace(/\\/g, '/').replace(/(["$`])/g, '\\$1')}"`;

/** Puts an executable sh script at `node_modules/.bin/clara`, where an install would. */
function localClara(dir: string, body: string): void {
  const bin = join(dir, 'node_modules', '.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'clara'), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, 'clara'), 0o755);
}

/** Clara from source, as the hooks would start an installed one. */
function realClara(dir: string): void {
  const clara = claraFromSource();
  localClara(dir, `exec ${[clara.command, ...clara.args].map(quote).join(' ')} "$@"`);
}

/** A stand-in that writes how it was called, one line a call, and exits with `code`. */
function recordingClara(dir: string, code = 0): string {
  const log = join(dir, 'calls.txt');
  localClara(dir, `echo "$*" >> ${quote(log)}\nexit ${code}`);
  return log;
}

function calls(log: string): string[] {
  return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
}

/** The PATH with every folder that holds a `clara` taken out. */
function pathWithoutClara(): string {
  return (process.env.PATH ?? '')
    .split(delimiter)
    .filter((folder) => folder !== '' && !existsSync(join(folder, 'clara')))
    .join(delimiter);
}

/** A repository with a committed board holding APP-1, and node_modules kept out of git. */
async function repo(): Promise<CliSession> {
  const s = cliSession({ git: true });
  await s.ok(['init', '--yes', '--key', 'APP']);
  await s.ok(['add', 'Sign in with email']);
  writeFileSync(join(s.dir, '.git', 'info', 'exclude'), 'node_modules/\ncalls.txt\n');
  git(s.dir, ['add', '-A']);
  git(s.dir, ['commit', '-q', '-m', 'Track the work on a Clara board']);
  return s;
}

/** Commits a new file, and returns everything git and its hooks printed. */
function commitFile(dir: string, file: string, message: string, env = {}): string {
  writeFileSync(join(dir, file), `${message}\n`);
  git(dir, ['add', '--', file]);
  const ran = spawnSync('git', ['commit', '-q', '-m', message], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  expect(ran.status, ran.stderr).toBe(0);
  return `${ran.stdout}${ran.stderr}`;
}

// Git runs Clara from source for some of these, which takes a second or two each time.
describe('clara hooks', { timeout: 60_000 }, () => {
  it('installs post-commit and post-merge hooks that git runs, marked as Clara’s', async () => {
    const s = await repo();
    const out = await s.ok(['hooks', 'install']);
    expect(out).toContain(`Installed the post-commit and post-merge hooks in ${HOOKS_DIR}.`);
    expect(out).toContain('They never pull, commit or push');
    for (const name of HOOKS) {
      const path = join(s.dir, HOOKS_DIR, name);
      expect(readFileSync(path, 'utf8')).toBe(hookScript(name));
      if (process.platform !== 'win32') expect(statSync(path).mode & 0o111).toBe(0o111);
    }
    expect(hookScript('post-commit')).toContain(HOOK_MARK);
    expect(hookScript('post-commit')).toContain(HOOK_ARGS);

    // Again: nothing to write, and it says so.
    expect(await s.ok(['hooks', 'install'])).toContain("are Clara's already");
  });

  it('links a commit to its ticket as it is made, and leaves committing the board to sync', async () => {
    const s = await repo();
    realClara(s.dir);
    await s.ok(['hooks', 'install']);
    const before = git(s.dir, ['rev-list', '--count', 'HEAD']);

    commitFile(s.dir, 'form.txt', 'APP-1: the sign-in form');

    // The person's commit is the newest one: the hook made none of its own.
    expect(git(s.dir, ['rev-list', '--count', 'HEAD'])).toBe(`${Number(before) + 1}\n`);
    expect(git(s.dir, ['log', '-1', '--format=%s'])).toBe('APP-1: the sign-in form\n');
    const shown = await s.ok(['show', 'APP-1']);
    expect(shown).toMatch(/^Commits +1$/m);
    expect(shown).toMatch(/^ {2}[0-9a-f]{7} {2}APP-1: the sign-in form +Ada Lovelace$/m);
    // What it recorded waits in .clara, and nowhere else changed.
    const changed = git(s.dir, ['status', '--porcelain'])
      .split('\n')
      .filter(Boolean)
      .map((line) => line.slice(3));
    expect(changed.length).toBeGreaterThan(0);
    for (const path of changed) expect(path.startsWith('.clara/')).toBe(true);

    // clara sync commits it, and its own commit sets the hook off for nothing.
    const synced = await s.ok(['sync']);
    expect(synced).toContain('Nothing new: the board already follows the repository.');
    expect(synced).toMatch(/Committed the board as [0-9a-f]{7}\./);
    expect(git(s.dir, ['status', '--porcelain'])).toBe('');
  });

  it('closes the ticket a merge brings onto the base branch, after the merge', async () => {
    const s = await repo();
    realClara(s.dir);
    await s.ok(['hooks', 'install']);
    git(s.dir, ['switch', '-q', '-c', 'app-1-sign-in']);
    // Skip the hook here: this test is about the merge.
    commitFile(s.dir, 'form.txt', 'The sign-in form, fixes APP-1', { CLARA_SYNCING: '1' });
    git(s.dir, ['switch', '-q', 'main']);
    git(s.dir, ['merge', '-q', '--no-ff', 'app-1-sign-in', '-m', 'Merge app-1-sign-in']);

    expect(/^status: (\S+)$/m.exec(s.file('tickets/APP-1.md'))?.[1]).toBe('done');
    expect(await s.ok(['show', 'APP-1'])).toMatch(/^Branch +app-1-sign-in$/m);
    // The commit that says it fixes the ticket, and the merge that landed it.
    const fixing = git(s.dir, ['rev-parse', 'app-1-sign-in']).trim();
    const merge = git(s.dir, ['rev-parse', 'HEAD']).trim();
    // The hook runs the real Clara on the real clock, so the event lands in this month's log.
    const moved = readdirSync(join(s.dir, '.clara', 'activity'))
      .filter((name) => name.endsWith('.jsonl'))
      .flatMap((name) => s.file(`activity/${name}`).split('\n'))
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line))
      .filter((event) => event.kind === 'moved' && event.ticket === 'APP-1');
    expect(moved).toHaveLength(1);
    expect(moved[0].data).toEqual({
      from: 'todo',
      to: 'done',
      via: 'merge',
      commit: fixing,
      merge,
    });
  });

  it('runs sync without pulling, committing or pushing, and only where it should', async () => {
    const s = await repo();
    const log = recordingClara(s.dir);
    await s.ok(['hooks', 'install']);

    commitFile(s.dir, 'a.txt', 'One');
    expect(calls(log)).toEqual([HOOK_ARGS]);

    // Sync's own commits and pulls, and an agent's run, set nothing off.
    commitFile(s.dir, 'b.txt', 'Two', { CLARA_SYNCING: '1' });
    commitFile(s.dir, 'c.txt', 'Three', { CLARA_RUN: '01JD0Z6Q8X4T2V9K3M5N7P1R2S' });
    expect(calls(log)).toHaveLength(1);

    // The merge hook runs it the same way.
    git(s.dir, ['switch', '-q', '-c', 'side']);
    commitFile(s.dir, 'd.txt', 'Four', { CLARA_SYNCING: '1' });
    git(s.dir, ['switch', '-q', 'main']);
    git(s.dir, ['merge', '-q', '--no-ff', 'side', '-m', 'Merge side']);
    expect(calls(log)).toEqual([HOOK_ARGS, HOOK_ARGS]);
  });

  it('waits while git replays commits, so a rebase or a cherry-pick is never stopped', async () => {
    const s = await repo();
    const log = recordingClara(s.dir);
    await s.ok(['hooks', 'install']);
    git(s.dir, ['switch', '-q', '-c', 'app-1-sign-in']);
    commitFile(s.dir, 'form.txt', 'APP-1: the form', { CLARA_SYNCING: '1' });
    commitFile(s.dir, 'link.txt', 'APP-1: the link', { CLARA_SYNCING: '1' });
    git(s.dir, ['switch', '-q', 'main']);
    commitFile(s.dir, 'readme.txt', 'Say what the app is', { CLARA_SYNCING: '1' });
    git(s.dir, ['switch', '-q', '-c', 'picked']);
    git(s.dir, ['switch', '-q', 'app-1-sign-in']);

    git(s.dir, ['rebase', '-q', 'main']);
    git(s.dir, ['switch', '-q', 'picked']);
    git(s.dir, ['cherry-pick', 'main..app-1-sign-in']);
    git(s.dir, ['revert', '--no-edit', 'HEAD~2..HEAD']);
    expect(git(s.dir, ['log', '--format=%s', 'main..picked']).split('\n').filter(Boolean)).toEqual([
      'Revert "APP-1: the form"',
      'Revert "APP-1: the link"',
      'APP-1: the link',
      'APP-1: the form',
    ]);
    expect(calls(log)).toEqual([]);

    // A single cherry-pick replays nothing after it: the board follows it.
    git(s.dir, ['cherry-pick', 'app-1-sign-in']);
    expect(calls(log)).toEqual([HOOK_ARGS]);
  });

  it('runs no clara that came in a commit', async () => {
    const s = await repo();
    const log = recordingClara(s.dir);
    await s.ok(['hooks', 'install']);
    // Someone committed node_modules, and a clara in it: the hook will not run that.
    git(s.dir, ['add', '-f', join('node_modules', '.bin', 'clara')]);
    commitFile(s.dir, 'a.txt', 'One', { PATH: pathWithoutClara() });
    expect(calls(log)).toEqual([]);
  });

  it('never stops a commit: no Clara does nothing, a failing one says one line', async () => {
    const s = await repo();
    await s.ok(['hooks', 'install']);

    // No Clara in node_modules nor on the PATH: the commit goes through, silently.
    const quiet = commitFile(s.dir, 'a.txt', 'One', { PATH: pathWithoutClara() });
    expect(quiet).toBe('');
    expect(git(s.dir, ['log', '-1', '--format=%s'])).toBe('One\n');

    // A sync that fails: the commit still goes through, and the hook says so once.
    recordingClara(s.dir, 1);
    const said = commitFile(s.dir, 'b.txt', 'Two');
    expect(said.trim()).toBe('clara: the board could not follow this; run clara sync to see why.');
    expect(git(s.dir, ['log', '-1', '--format=%s'])).toBe('Two\n');
  });

  it('changes no hook another tool wrote, and refuses a hooks folder another tool manages', async () => {
    const s = await repo();
    const theirs = '#!/bin/sh\nnpm run lint-staged\n';
    const path = join(s.dir, HOOKS_DIR, 'post-merge');
    writeFileSync(path, theirs);

    const refused = await s.clara(['hooks', 'install', '--json']);
    expect(refused.code).toBe(3);
    expect(JSON.parse(refused.err).error.code).toBe('UNSAFE_EDIT');
    expect(refused.err).toContain('its own post-merge hook');
    expect(refused.err).toContain(HOOK_COMMAND);
    // Nothing written, not even the hook that was free.
    expect(readFileSync(path, 'utf8')).toBe(theirs);
    expect(existsSync(join(s.dir, HOOKS_DIR, 'post-commit'))).toBe(false);

    git(s.dir, ['config', 'core.hooksPath', '.husky']);
    const managed = await s.clara(['hooks', 'install']);
    expect(managed.code).toBe(3);
    expect(managed.err).toContain('runs its hooks from .husky, as core.hooksPath says');
    expect(readdirSync(s.dir)).not.toContain('.husky');
  });

  it('removes only its own hooks', async () => {
    const s = await repo();
    await s.ok(['hooks', 'install']);
    const theirs = '#!/bin/sh\necho theirs\n';
    writeFileSync(join(s.dir, HOOKS_DIR, 'post-merge'), theirs);

    expect(await s.ok(['hooks', 'remove'])).toContain(
      `Removed Clara's post-commit hook from ${HOOKS_DIR}.`,
    );
    expect(existsSync(join(s.dir, HOOKS_DIR, 'post-commit'))).toBe(false);
    expect(readFileSync(join(s.dir, HOOKS_DIR, 'post-merge'), 'utf8')).toBe(theirs);
    expect(await s.ok(['hooks', 'remove'])).toContain('nothing to remove');
  });

  it('is open to an agent setting the repository up for a person (D-157)', async () => {
    const s = await repo();
    const installed = await s.clara(['hooks', 'install', '--as', 'agent:claude']);
    expect(installed.code).toBe(0);
    expect(existsSync(join(s.dir, HOOKS_DIR, 'post-commit'))).toBe(true);
  });

  it('serves every worktree of the repository from one hooks folder', async () => {
    const s = await repo();
    const tree = join(tempDir('clara-tree-'), 'tree');
    git(s.dir, ['worktree', 'add', '-q', '-b', 'app-1-tree', tree]);
    const json = JSON.parse(await s.ok(['hooks', 'install', '--json'], { cwd: tree }));
    expect(json.written).toEqual([...HOOKS]);
    expect(existsSync(join(s.dir, HOOKS_DIR, 'post-commit'))).toBe(true);
    git(s.dir, ['worktree', 'remove', '--force', tree]);
  });
});
