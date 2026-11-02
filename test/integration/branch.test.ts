/**
 * What review and landing ask of git (D9), against real git: what a branch changes, whether
 * it merges cleanly, the merge itself, and the push to a remote, which here is a bare
 * repository in a temporary folder.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClaraError } from '../../library/errors.js';
import {
  branchDiff,
  diffStat,
  hasRemote,
  mergeBranch,
  mergeConflicts,
  pushBranch,
} from '../../library/git/branch.js';
import { removeDir, sharedTempDir, tempDir } from '../helpers/tmp.js';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

let template = '';

beforeAll(() => {
  template = join(sharedTempDir(), 'template');
  mkdirSync(template);
  git(template, 'init', '-q', '-b', 'main');
  git(template, 'config', 'user.name', 'Ada Lovelace');
  git(template, 'config', 'user.email', 'ada@example.com');
  git(template, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(template, 'README.md'), '# app\n\nSigns people in.\n');
  writeFileSync(join(template, 'notes.txt'), 'one\ntwo\nthree\n');
  git(template, 'add', '.');
  git(template, 'commit', '-q', '-m', 'start');
});

afterAll(() => removeDir(dirname(template)));

/** A copy of the template with a branch that changes two files and adds a binary one. */
function repo() {
  const dir = tempDir();
  const root = join(dir, 'app');
  cpSync(template, root, { recursive: true });
  git(root, 'switch', '-q', '-c', 'clara/APP-1-sign-in');
  writeFileSync(join(root, 'README.md'), '# app\n\nSigns people in with a link.\nLinks expire.\n');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'link.ts'), 'export const TTL = 15;\n');
  writeFileSync(join(root, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 0, 3]));
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'sign in with a link');
  git(root, 'switch', '-q', 'main');
  return { dir, root };
}

function refusal(action: () => unknown): ClaraError {
  try {
    action();
  } catch (error) {
    return error as ClaraError;
  }
  throw new Error('expected it to fail');
}

describe('diffStat and branchDiff', () => {
  it('count what a branch changes since it left the base, a binary file as no lines', () => {
    const { root } = repo();
    // The base moving on since does not count: three dots compare from where they parted.
    writeFileSync(join(root, 'CHANGELOG.md'), '# Changes\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'changelog');

    const files = diffStat(root, 'main', 'clara/APP-1-sign-in');
    expect(files).toEqual([
      { path: 'README.md', added: 2, removed: 1 },
      { path: 'logo.png', added: 0, removed: 0 },
      { path: 'src/link.ts', added: 1, removed: 0 },
    ]);
    expect(diffStat(root, 'main', 'main')).toEqual([]);
    expect(diffStat(root, 'main', 'clara/APP-404')).toBeUndefined();
  });

  it('give the diff whole, or cut at the end of a line', () => {
    const { root } = repo();
    const whole = branchDiff(root, 'main', 'clara/APP-1-sign-in', 100_000);
    expect(whole?.cut).toBe(false);
    expect(whole?.text).toContain('+Links expire.');
    expect(whole?.text).toContain('+export const TTL = 15;');

    const cut = branchDiff(root, 'main', 'clara/APP-1-sign-in', 120);
    expect(cut?.cut).toBe(true);
    expect(cut?.text.length).toBeLessThanOrEqual(120);
    expect(cut?.text.endsWith('\n')).toBe(true);
    expect(whole?.text.startsWith(cut?.text ?? '-')).toBe(true);
    expect(branchDiff(root, 'main', 'clara/APP-404', 100)).toBeUndefined();
  });
});

describe('mergeConflicts and mergeBranch', () => {
  it('find nothing in the way of a clean merge, then merge with a commit of its own', () => {
    const { root } = repo();
    expect(mergeConflicts(root, 'main', 'clara/APP-1-sign-in')).toEqual([]);
    const before = git(root, 'rev-parse', 'HEAD');
    const commit = mergeBranch(root, 'clara/APP-1-sign-in', 'Merge APP-1: Sign in with a link');
    expect(commit).toBe(git(root, 'rev-parse', 'HEAD'));
    // Always a merge commit, with the message given, even when it could fast-forward.
    expect(git(root, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ')).toHaveLength(3);
    expect(git(root, 'log', '-1', '--format=%s')).toBe('Merge APP-1: Sign in with a link');
    expect(git(root, 'rev-parse', 'HEAD^1')).toBe(before);
    expect(readFileSync(join(root, 'src', 'link.ts'), 'utf8')).toBe('export const TTL = 15;\n');
  });

  it('name the files that conflict, and leave the checkout as it was when a merge stops', () => {
    const { root } = repo();
    writeFileSync(join(root, 'README.md'), '# app\n\nSigns people in with a password.\n');
    git(root, 'commit', '-q', '-am', 'passwords');
    const head = git(root, 'rev-parse', 'HEAD');

    expect(mergeConflicts(root, 'main', 'clara/APP-1-sign-in')).toEqual(['README.md']);
    const error = refusal(() => mergeBranch(root, 'clara/APP-1-sign-in', 'Merge APP-1'));
    expect(error.code).toBe('GIT_ERROR');
    expect(error.message).toContain('could not merge clara/APP-1-sign-in');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(root, '.git', 'MERGE_HEAD'))).toBe(false);
  });

  it('cannot tell about a branch that is not there', () => {
    const { root } = repo();
    expect(mergeConflicts(root, 'main', 'clara/APP-404')).toBeUndefined();
    expect(refusal(() => mergeBranch(root, 'clara/APP-404', 'Merge')).code).toBe('GIT_ERROR');
  });
});

describe('hasRemote and pushBranch', () => {
  it('push the branch under its own name and track it, never forced', () => {
    const { dir, root } = repo();
    expect(hasRemote(root, 'origin')).toBe(false);
    const remote = join(dir, 'remote.git');
    git(dir, 'init', '-q', '--bare', remote);
    git(root, 'remote', 'add', 'origin', remote);
    expect(hasRemote(root, 'origin')).toBe(true);

    pushBranch(root, 'origin', 'clara/APP-1-sign-in');
    expect(git(remote, 'rev-parse', 'refs/heads/clara/APP-1-sign-in')).toBe(
      git(root, 'rev-parse', 'clara/APP-1-sign-in'),
    );
    expect(git(root, 'rev-parse', '--abbrev-ref', 'clara/APP-1-sign-in@{upstream}')).toBe(
      'origin/clara/APP-1-sign-in',
    );

    // Someone moves the remote branch on; the push that would undo their work is refused.
    git(root, 'switch', '-q', 'clara/APP-1-sign-in');
    git(root, 'commit', '-q', '--amend', '-m', 'rewritten');
    git(root, 'switch', '-q', 'main');
    const error = refusal(() => pushBranch(root, 'origin', 'clara/APP-1-sign-in'));
    expect(error.code).toBe('GIT_ERROR');
    expect(error.message).toContain('could not push clara/APP-1-sign-in to origin');
    expect(error.hint).toContain('git push --set-upstream origin clara/APP-1-sign-in');
  });

  it('fails with git words when there is nowhere to push', () => {
    const { root } = repo();
    const error = refusal(() => pushBranch(root, 'origin', 'clara/APP-1-sign-in'));
    expect(error.code).toBe('GIT_ERROR');
    expect(error.message).not.toContain('git gave no reason');
  });
});
