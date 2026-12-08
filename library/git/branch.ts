/**
 * What review and landing ask of git about a ticket's branch (D9): what it changes, whether
 * it merges cleanly, the merge itself, and the push that comes before a pull request. Each
 * call runs the `git` program with fixed arguments in the main checkout; nothing from the
 * repository's config is run. Only `pushBranch` reaches a remote, and only landing calls it.
 */
import fs from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fail } from '../errors.js';
import { runGit as git, gitSaid as said } from './exec.js';

/** How long a push may take before Clara gives up on it. */
const PUSH_TIMEOUT_MS = 120_000;

/**
 * What `branch` changes since it left `base`, file by file with lines added and removed, as
 * `git diff --numstat`. Nothing when git cannot tell, as for a branch that is not there.
 */
export function diffStat(
  root: string,
  base: string,
  branch: string,
): { path: string; added: number; removed: number }[] | undefined {
  const ran = git(root, [
    'diff',
    '--numstat',
    '--no-renames',
    '--no-ext-diff',
    '--no-textconv',
    '-z',
    `${base}...${branch}`,
    '--',
  ]);
  if (!ran.ok) return undefined;
  const files: { path: string; added: number; removed: number }[] = [];
  for (const entry of ran.stdout.split('\0')) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(entry);
    if (match === null) continue;
    // A binary file has no lines to count: git writes `-`.
    const count = (text: string) => (text === '-' ? 0 : Number(text));
    files.push({
      path: match[3] as string,
      added: count(match[1] as string),
      removed: count(match[2] as string),
    });
  }
  return files;
}

/**
 * The changes themselves, as a unified diff of what `branch` changes since it left `base`,
 * cut to `limit` characters at a line's end. Nothing when git cannot tell.
 */
export function branchDiff(
  root: string,
  base: string,
  branch: string,
  limit: number,
): { text: string; cut: boolean } | undefined {
  const ran = git(root, [
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    `${base}...${branch}`,
    '--',
  ]);
  if (!ran.ok) return undefined;
  if (ran.stdout.length <= limit) return { text: ran.stdout, cut: false };
  const end = ran.stdout.lastIndexOf('\n', limit);
  return { text: ran.stdout.slice(0, end > 0 ? end + 1 : limit), cut: true };
}

/**
 * The files that would conflict if `branch` were merged into `base`, found without touching
 * a checkout (`git merge-tree`, git 2.38 and later). Empty when it merges cleanly; nothing
 * when this git cannot tell, so the merge itself has the last word.
 */
export function mergeConflicts(root: string, base: string, branch: string): string[] | undefined {
  const ran = git(root, [
    'merge-tree',
    '--write-tree',
    '--name-only',
    '--no-messages',
    base,
    branch,
  ]);
  // The tree it wrote, then one conflicted file per line. Git says 1 for a conflict, and
  // also for a branch it cannot find, when it writes no tree.
  const [tree = '', ...files] = ran.stdout.split('\n');
  if (!/^[0-9a-f]{40,64}$/.test(tree)) return undefined;
  if (ran.status === 0) return [];
  if (ran.status !== 1) return undefined;
  return [...new Set(files.map((line) => line.trim()).filter((line) => line !== ''))];
}

/**
 * Merges `branch` into the branch checked out at `root`, always with a merge commit, and
 * returns that commit. Given `commit`, it merges that commit of the branch and nothing the
 * branch gained since. A merge that stops part way is undone, so the checkout is left as it
 * was, and the failure carries git's words.
 */
export function mergeBranch(
  root: string,
  branch: string,
  message: string,
  commit?: string,
): string {
  const ran = git(root, ['merge', '--no-ff', '--no-edit', '-m', message, commit ?? branch]);
  if (!ran.ok) {
    const where = git(root, ['rev-parse', '--git-path', 'MERGE_HEAD']).stdout.trim();
    const mergeHead = where === '' || isAbsolute(where) ? where : join(root, where);
    if (mergeHead !== '' && fs.existsSync(mergeHead)) git(root, ['merge', '--abort']);
    throw fail(
      'GIT_ERROR',
      `Git could not merge ${branch}: ${said(ran)}`,
      `Merge it by hand with \`git merge --no-ff ${branch}\`, or fix what git reports first.`,
      { branch },
    );
  }
  return git(root, ['rev-parse', '--verify', 'HEAD']).stdout.trim();
}

/** Whether the repository at `root` has a remote of this name. Reads the config only. */
/**
 * Merges `commit` into `branch` without a checkout of `branch` (D-179): git writes the merged
 * tree, makes the merge commit on it and moves the branch to it, only if the branch is still
 * where it was. Fails with GIT_ERROR on a conflict, or when the branch moved meanwhile.
 * Returns the merge commit.
 */
export function mergeIntoBranch(
  root: string,
  branch: string,
  commit: string,
  message: string,
): string {
  const tip = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]);
  const from = tip.stdout.trim();
  const refuse = (why: string): never => {
    throw fail(
      'GIT_ERROR',
      `Git could not merge ${commit.slice(0, 12)} into ${branch}: ${why}`,
      `Merge it by hand in a checkout of ${branch} with \`git merge --no-ff ${commit.slice(0, 12)}\`.`,
      { branch },
    );
  };
  if (!tip.ok || from === '') refuse('the branch is not there.');
  const tree = git(root, ['merge-tree', '--write-tree', '--no-messages', from, commit]);
  const written = tree.stdout.split('\n')[0]?.trim() ?? '';
  if (tree.status !== 0 || !/^[0-9a-f]{40,64}$/.test(written)) {
    refuse(tree.status === 1 ? 'they conflict.' : said(tree));
  }
  const made = git(root, ['commit-tree', written, '-p', from, '-p', commit, '-m', message]);
  const merge = made.stdout.trim();
  if (!made.ok || !/^[0-9a-f]{40,64}$/.test(merge)) refuse(said(made));
  const moved = git(root, ['update-ref', '-m', message, `refs/heads/${branch}`, merge, from]);
  if (!moved.ok) refuse(said(moved));
  return merge;
}

export function hasRemote(root: string, remote: string): boolean {
  return git(root, ['remote', 'get-url', remote]).ok;
}

/**
 * Pushes `branch` to `remote` under the same name and makes it the branch's upstream. Given
 * `commit`, it pushes that commit as the branch, and nothing the branch gained since. Never
 * forced: a branch the remote has moved on is refused by git, and so here.
 */
export function pushBranch(
  root: string,
  remote: string,
  branch: string,
  commit?: string,
  env?: Record<string, string>,
): void {
  const ran = git(
    root,
    ['push', '--set-upstream', remote, `${commit ?? `refs/heads/${branch}`}:refs/heads/${branch}`],
    { timeout: PUSH_TIMEOUT_MS, ...(env !== undefined && { env }) },
  );
  if (ran.ok && commit !== undefined) {
    // Git makes no upstream for a push named by a commit. It is a convenience for the person's
    // own `git push` later, so the push stands without it.
    git(root, ['branch', `--set-upstream-to=${remote}/${branch}`, branch]);
  }
  if (!ran.ok) {
    throw fail(
      'GIT_ERROR',
      `Git could not push ${branch} to ${remote}: ${said(ran)}`,
      `Push it by hand with \`git push --set-upstream ${remote} ${branch}\`, then approve again.`,
      { branch, remote },
    );
  }
}
