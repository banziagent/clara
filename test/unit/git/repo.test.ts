import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  commitFolders,
  currentBranch,
  headCommit,
  uncommittedFiles,
} from '../../../library/git/repo.js';
import { tempDir } from '../../helpers/tmp.js';

function repo(): { dir: string; git: (...args: string[]) => string } {
  const dir = tempDir();
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Ada');
  git('config', 'user.email', 'ada@example.com');
  git('config', 'commit.gpgsign', 'false');
  return { dir, git };
}

function commitAll(git: (...args: string[]) => string, message: string): string {
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD').trim();
}

describe('headCommit', () => {
  it('is nothing outside a repository and before the first commit', () => {
    expect(headCommit(tempDir())).toBeUndefined();
    expect(headCommit(repo().dir)).toBeUndefined();
  });

  it('is the full id of the commit checked out, from any folder in it', () => {
    const { dir, git } = repo();
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'a.ts'), 'export {};\n');
    const sha = commitAll(git, 'first');
    expect(headCommit(dir)).toBe(sha);
    expect(headCommit(join(dir, 'src'))).toBe(sha);
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('currentBranch', () => {
  it('names the branch, and is nothing when HEAD is detached or there is no repository', () => {
    const { dir, git } = repo();
    writeFileSync(join(dir, 'a.txt'), 'a\n');
    const sha = commitAll(git, 'first');
    expect(currentBranch(dir)).toBe('main');
    git('checkout', '-q', '-b', 'feature/links');
    expect(currentBranch(dir)).toBe('feature/links');
    git('checkout', '-q', sha);
    expect(currentBranch(dir)).toBeUndefined();
    expect(currentBranch(tempDir())).toBeUndefined();
  });
});

describe('uncommittedFiles', () => {
  it('is nothing outside a repository', () => {
    expect(uncommittedFiles(tempDir())).toBeUndefined();
  });

  it('lists changed tracked files across the repository, but not the board or untracked files', () => {
    const { dir, git } = repo();
    mkdirSync(join(dir, 'src'));
    mkdirSync(join(dir, '.clara', 'tickets'), { recursive: true });
    writeFileSync(join(dir, 'README.md'), 'readme\n');
    writeFileSync(join(dir, 'src', 'app.ts'), 'one\n');
    writeFileSync(join(dir, 'src', 'old.ts'), 'old\n');
    writeFileSync(join(dir, '.clara', 'tickets', 'WEB-1.md'), 'ticket\n');
    commitAll(git, 'first');
    expect(uncommittedFiles(dir)).toEqual([]);

    writeFileSync(join(dir, '.clara', 'tickets', 'WEB-1.md'), 'ticket, moved\n');
    writeFileSync(join(dir, 'build.log'), 'untracked\n');
    expect(uncommittedFiles(dir)).toEqual([]);

    writeFileSync(join(dir, 'src', 'app.ts'), 'two\n');
    renameSync(join(dir, 'src', 'old.ts'), join(dir, 'src', 'new.ts'));
    git('add', '-A', 'src');
    writeFileSync(join(dir, 'README.md'), 'changed\n');
    // Asked from a folder below the top, it still sees the whole repository.
    expect(uncommittedFiles(join(dir, 'src'))?.sort()).toEqual([
      'README.md',
      'src/app.ts',
      'src/new.ts',
    ]);
  });
});

describe('commitFolders', () => {
  it('names what a commit on the branch writes outside its worktree, and no other ref', () => {
    const { dir, git } = repo();
    writeFileSync(join(dir, 'a.txt'), 'a');
    commitAll(git, 'first');
    const tree = join(tempDir(), 'tree');
    git('worktree', 'add', '-q', '-b', 'clara/CLA-12', tree);
    // The system's own spelling, as on Windows git's slashes and a temp folder's short name differ.
    const common = join(realpathSync.native(dir), '.git');
    expect(commitFolders(tree, 'clara/CLA-12')).toEqual([
      join(common, 'worktrees', 'tree'),
      join(common, 'objects'),
      join(common, 'refs', 'heads', 'clara'),
      join(common, 'logs', 'refs', 'heads', 'clara'),
    ]);
    // The main checkout's own git folder is the shared one.
    expect(commitFolders(dir, 'main')).toEqual([
      common,
      join(common, 'objects'),
      join(common, 'refs', 'heads'),
      join(common, 'logs', 'refs', 'heads'),
    ]);
    expect(commitFolders(tempDir(), 'main')).toBeUndefined();
    expect(commitFolders(tree, '../../config')).toBeUndefined();
  });

  it('makes the ref folders when the branch’s ref was packed away', () => {
    const { dir, git } = repo();
    writeFileSync(join(dir, 'a.txt'), 'a');
    commitAll(git, 'first');
    git('branch', 'clara/CLA-3');
    git('pack-refs', '--all');
    const common = join(realpathSync.native(dir), '.git');
    expect(existsSync(join(common, 'refs', 'heads', 'clara'))).toBe(false);
    expect(commitFolders(dir, 'clara/CLA-3')).toContain(join(common, 'refs', 'heads', 'clara'));
    expect(existsSync(join(common, 'refs', 'heads', 'clara'))).toBe(true);
  });
});
