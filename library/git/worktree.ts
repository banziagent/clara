/**
 * Git's linked worktrees, which give each run a checkout of its own on a branch of its own,
 * so agents working in parallel never touch each other's files or the person's checkout.
 * Each call runs the `git` program with fixed arguments in the main checkout; nothing from
 * the repository's config is run.
 */
import fs from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fail } from '../errors.js';
import { runGit as git, gitSaid as said } from './exec.js';

export interface Worktree {
  /** The worktree's folder, as git wrote it. */
  path: string;
  /** The commit checked out. */
  head: string;
  /** The branch checked out, without `refs/heads/`; none when HEAD is detached. */
  branch?: string;
  /** True for the main checkout, which is always first. */
  main: boolean;
}

/** Every worktree of the repository at `root`, the main checkout first. */
export function listWorktrees(root: string): Worktree[] {
  const ran = git(root, ['worktree', 'list', '--porcelain']);
  if (!ran.ok)
    throw fail(
      'GIT_ERROR',
      `Git could not list the worktrees: ${said(ran)}`,
      'Run `git worktree list` in the repository to see what git says.',
    );
  const trees: Worktree[] = [];
  for (const block of ran.stdout.split(/\n\n+/)) {
    const lines = block.split('\n').filter((line) => line !== '');
    const path = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    if (path === undefined) continue;
    const head = lines.find((line) => line.startsWith('HEAD '))?.slice('HEAD '.length) ?? '';
    const ref = lines.find((line) => line.startsWith('branch '))?.slice('branch '.length);
    trees.push({
      path,
      head,
      ...(ref?.startsWith('refs/heads/') && { branch: ref.slice('refs/heads/'.length) }),
      main: trees.length === 0,
    });
  }
  return trees;
}

/**
 * `path` with every link followed. For a path that is not there, the nearest folder above it
 * that is stands in, so a deleted worktree still matches the path git wrote for it (on macOS
 * the temporary folder `/var` is a link to `/private/var`).
 */
function realPath(path: string): string {
  const rest: string[] = [];
  let current = resolve(path);
  for (;;) {
    try {
      return join(fs.realpathSync.native(current), ...rest);
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(path);
      rest.unshift(basename(current));
      current = parent;
    }
  }
}

/** Whether two paths name the same folder, links followed. */
export function samePath(a: string, b: string): boolean {
  const [x, y] = [realPath(a), realPath(b)];
  return process.platform === 'win32' || process.platform === 'darwin'
    ? x.toLowerCase() === y.toLowerCase()
    : x === y;
}

/** The worktree at `path`, if git knows one there. */
export function worktreeAt(root: string, path: string): Worktree | undefined {
  return listWorktrees(root).find((tree) => samePath(tree.path, path));
}

export function branchExists(root: string, branch: string): boolean {
  return git(root, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).ok;
}

/** The commit a local branch is at, or nothing when there is no such branch. */
export function branchTip(root: string, branch: string): string | undefined {
  const ran = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]);
  return ran.ok ? ran.stdout.trim() : undefined;
}

/**
 * The commit a new branch starts from: the local branch `base`, or else the one fetched from
 * `origin`, so a fresh clone that only has `origin/main` still works.
 */
export function baseCommit(root: string, base: string): string | undefined {
  for (const ref of [`refs/heads/${base}`, `refs/remotes/origin/${base}`]) {
    const ran = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (ran.ok) return ran.stdout.trim();
  }
  return undefined;
}

/**
 * Adds a worktree at `path`: on `branch` when it exists, or on a new `branch` started at
 * `from`. The new branch tracks nothing, so nothing is pushed by accident.
 */
export function addWorktree(root: string, path: string, branch: string, from?: string): void {
  const ran =
    from === undefined
      ? git(root, ['worktree', 'add', '--quiet', path, branch])
      : git(root, ['worktree', 'add', '--quiet', '--no-track', '-b', branch, path, from]);
  if (!ran.ok) {
    throw fail(
      'GIT_ERROR',
      `Git could not make a worktree for ${branch}: ${said(ran)}`,
      'If the branch is checked out somewhere else, switch that checkout to another branch.',
    );
  }
}

/**
 * Removes the worktree at `path`, with whatever is in it that is not committed: a run's
 * worktree is Clara's, and what matters in it is on its branch. Forgets worktrees whose
 * folders are gone while it is at it.
 */
export function removeWorktree(root: string, path: string): void {
  if (worktreeAt(root, path) !== undefined) {
    const ran = git(root, ['worktree', 'remove', '--force', '--force', path]);
    if (!ran.ok) {
      throw fail(
        'GIT_ERROR',
        `Git could not remove the worktree ${path}: ${said(ran)}`,
        'Close anything that has a file open in it, then try again.',
      );
    }
  }
  git(root, ['worktree', 'prune']);
}

/** Forgets worktrees whose folders were deleted by hand. */
export function pruneWorktrees(root: string): void {
  git(root, ['worktree', 'prune']);
}

/** Deletes `branch`, merged or not. A branch that is not there is already deleted. */
/**
 * The name to give git for the base branch in a command a person or an agent reads: `base`
 * when it is a local branch, else `origin/<base>` when only that was fetched, as `baseCommit`
 * looks for it.
 */
export function baseName(root: string, base: string): string {
  if (branchExists(root, base)) return base;
  const remote = git(root, ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${base}`]);
  return remote.ok ? `origin/${base}` : base;
}

export function deleteBranch(root: string, branch: string): void {
  if (!branchExists(root, branch)) return;
  const ran = git(root, ['branch', '--quiet', '-D', branch]);
  if (!ran.ok) {
    throw fail(
      'GIT_ERROR',
      `Git could not delete the branch ${branch}: ${said(ran)}`,
      'If it is checked out somewhere, switch that checkout to another branch first.',
    );
  }
}

/** The commits on `branch` that `base` does not have, newest first, as full ids. */
export function commitsAhead(root: string, base: string, branch: string): string[] {
  const ran = git(root, ['rev-list', `${base}..${branch}`]);
  return ran.ok ? ran.stdout.split('\n').filter((line) => /^[0-9a-f]{40,64}$/.test(line)) : [];
}
