import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findBoard, mainCheckoutOf } from '../../../cli/where.js';
import { tempDir } from '../../helpers/tmp.js';

/**
 * A temp folder by its real path. On macOS the temp folder is reached through a symlink, and
 * git writes real paths into a worktree's files, so expectations use real paths throughout.
 */
// The system's real path: on Windows it spells out short names such as RUNNER~1, as git does.
const base = (): string => realpathSync.native(tempDir('clara-where-'));

function folder(...parts: string[]): string {
  const path = join(...parts);
  mkdirSync(path, { recursive: true });
  return path;
}

/** A `.clara` folder with a config.json, as `clara init` leaves it. */
function board(root: string): string {
  const dir = folder(root, '.clara');
  writeFileSync(join(dir, 'config.json'), '{}\n');
  return dir;
}

const hasGit = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;

/** Runs git in a temp folder, never in this repository, with a throwaway identity. */
function git(cwd: string, ...args: string[]): void {
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'init.defaultBranch=main',
      ...args,
    ],
    { cwd, stdio: 'pipe' },
  );
}

describe('findBoard', () => {
  it('says init would put the board in a plain folder when there is no repository', () => {
    const start = folder(base(), 'plain', 'deep');
    expect(findBoard(start)).toEqual({ dir: join(start, '.clara'), root: start, exists: false });
  });

  it('uses the folder it was started in for a plain folder with a .clara but no config', () => {
    const start = folder(base(), 'plain');
    folder(start, '.clara');
    expect(findBoard(start)).toEqual({ dir: join(start, '.clara'), root: start, exists: true });
  });

  it('finds a board with a config.json in a folder above, outside any repository', () => {
    const top = base();
    const dir = board(top);
    const start = folder(top, 'a', 'b', 'c');
    expect(findBoard(start)).toEqual({ dir, root: top, exists: true });
  });

  it('passes over a .clara above that has no config.json', () => {
    const top = base();
    folder(top, '.clara');
    const start = folder(top, 'a');
    expect(findBoard(start)).toEqual({ dir: join(start, '.clara'), root: start, exists: false });
  });

  it('puts the board at the top of a repository found by its .git folder', () => {
    const repo = base();
    folder(repo, '.git');
    const start = folder(repo, 'src', 'lib');
    expect(findBoard(start)).toEqual({ dir: join(repo, '.clara'), root: repo, exists: false });
    expect(findBoard(repo)).toEqual({ dir: join(repo, '.clara'), root: repo, exists: false });
  });

  it('finds the board at the top of a repository from a nested folder', () => {
    const repo = base();
    folder(repo, '.git');
    const dir = board(repo);
    expect(findBoard(folder(repo, 'src', 'lib'))).toEqual({ dir, root: repo, exists: true });
  });

  it('stops at the top of the repository, ignoring a board above it', () => {
    const outer = base();
    board(outer);
    const repo = folder(outer, 'repo');
    folder(repo, '.git');
    expect(findBoard(folder(repo, 'src'))).toEqual({
      dir: join(repo, '.clara'),
      root: repo,
      exists: false,
    });
  });

  it('takes the nearest board, inside the repository, over the one at its top', () => {
    const repo = base();
    folder(repo, '.git');
    board(repo);
    const pkg = folder(repo, 'packages', 'web');
    const dir = board(pkg);
    expect(findBoard(folder(pkg, 'src'))).toEqual({ dir, root: pkg, exists: true });
  });

  it('passes over a .clara without config.json inside the repository', () => {
    const repo = base();
    folder(repo, '.git');
    const sub = folder(repo, 'sub');
    folder(sub, '.clara');
    expect(findBoard(sub)).toEqual({ dir: join(repo, '.clara'), root: repo, exists: false });
  });

  it('counts a folder whose .git file has no commondir as a repository of its own', () => {
    // A submodule: its .git is a file pointing into the parent's .git/modules.
    const parent = base();
    folder(parent, '.git', 'modules', 'sub');
    board(parent);
    const sub = folder(parent, 'sub');
    writeFileSync(join(sub, '.git'), 'gitdir: ../.git/modules/sub\n');
    expect(findBoard(folder(sub, 'src'))).toEqual({
      dir: join(sub, '.clara'),
      root: sub,
      exists: false,
    });
  });

  it('counts a folder whose .git file says nothing as a repository of its own', () => {
    const repo = base();
    writeFileSync(join(repo, '.git'), 'not a git file\n');
    expect(findBoard(folder(repo, 'src'))).toEqual({
      dir: join(repo, '.clara'),
      root: repo,
      exists: false,
    });
  });

  it('uses the main checkout of a worktree described by hand, with relative paths', () => {
    const top = base();
    const main = folder(top, 'main');
    const gitDir = folder(main, '.git', 'worktrees', 'wt');
    writeFileSync(join(gitDir, 'commondir'), '../..\n');
    const dir = board(main);
    const wt = folder(top, 'wt');
    writeFileSync(join(wt, '.git'), 'gitdir: ../main/.git/worktrees/wt\r\n');
    expect(findBoard(folder(wt, 'src'))).toEqual({ dir, root: main, exists: true, worktree: wt });
  });

  it.skipIf(!hasGit)('uses the main checkout board from inside a real linked worktree', () => {
    const top = base();
    const repo = folder(top, 'repo');
    git(repo, 'init', '-q');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'first');
    const dir = board(repo);
    const wt = join(top, 'wt');
    git(repo, 'worktree', 'add', '-q', '--detach', wt);
    // The worktree has its own copy of the board, as a committed .clara would give it.
    board(wt);
    const deep = folder(wt, 'src', 'deep');

    expect(mainCheckoutOf(wt)).toBe(repo);
    expect(findBoard(deep)).toEqual({ dir, root: repo, exists: true, worktree: wt });
    expect(findBoard(wt)).toEqual({ dir, root: repo, exists: true, worktree: wt });
    // The main checkout itself is not a worktree of anything.
    expect(findBoard(folder(repo, 'src'))).toEqual({ dir, root: repo, exists: true });
  });

  it.skipIf(!hasGit)('points at the main checkout from a worktree before init made a board', () => {
    const top = base();
    const repo = folder(top, 'repo');
    git(repo, 'init', '-q');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'first');
    const wt = join(top, 'wt');
    git(repo, 'worktree', 'add', '-q', '--detach', wt);
    expect(findBoard(wt)).toEqual({
      dir: join(repo, '.clara'),
      root: repo,
      exists: false,
      worktree: wt,
    });
  });
});

describe('mainCheckoutOf', () => {
  it('gives undefined for a folder without a .git file', () => {
    const top = base();
    expect(mainCheckoutOf(top)).toBeUndefined();
    folder(top, '.git');
    expect(mainCheckoutOf(top)).toBeUndefined();
  });

  it('gives undefined when the .git file has no gitdir line', () => {
    const top = base();
    writeFileSync(join(top, '.git'), 'something else\n');
    expect(mainCheckoutOf(top)).toBeUndefined();
  });

  it('gives undefined for a submodule, whose git folder has no commondir', () => {
    const parent = base();
    folder(parent, '.git', 'modules', 'sub');
    const sub = folder(parent, 'sub');
    writeFileSync(join(sub, '.git'), 'gitdir: ../.git/modules/sub\n');
    expect(mainCheckoutOf(sub)).toBeUndefined();
  });

  it('follows an absolute gitdir and an absolute commondir', () => {
    const top = base();
    const main = folder(top, 'main');
    const gitDir = folder(main, '.git', 'worktrees', 'wt');
    writeFileSync(join(gitDir, 'commondir'), `${join(main, '.git')}\n`);
    const wt = folder(top, 'wt');
    writeFileSync(join(wt, '.git'), `gitdir:   ${gitDir}   \n`);
    expect(mainCheckoutOf(wt)).toBe(main);
  });

  it('follows a relative gitdir and a relative commondir', () => {
    const top = base();
    const main = folder(top, 'main');
    const gitDir = folder(main, '.git', 'worktrees', 'wt');
    writeFileSync(join(gitDir, 'commondir'), '../..');
    const wt = folder(top, 'nested', 'wt');
    writeFileSync(join(wt, '.git'), 'gitdir: ../../main/.git/worktrees/wt');
    expect(mainCheckoutOf(wt)).toBe(main);
  });
});
