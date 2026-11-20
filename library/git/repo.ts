/**
 * The few questions Clara asks git about a checkout: which commit and branch it is on, and
 * whether files outside `.clara` have changes that are not committed. Each runs the `git`
 * program with fixed arguments; nothing from the repository's config is run.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

function git(cwd: string, args: readonly string[]): string | undefined {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      // A repository can be large; the answers here are short, apart from `status`.
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return undefined;
  }
}

/** The full id of the commit checked out in `cwd`, or nothing outside a repository or before the first commit. */
export function headCommit(cwd: string): string | undefined {
  const sha = git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD'])?.trim();
  return sha !== undefined && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha) ? sha : undefined;
}

/**
 * Whether the board folder `board` is as the commit checked out holds it, with nothing in it
 * changed, added or deleted since. Nothing outside a repository.
 */
export function boardCommitted(cwd: string, board: string): boolean | undefined {
  const status = git(cwd, ['status', '--porcelain', '--untracked-files=all', '--', board]);
  return status === undefined ? undefined : status.trim() === '';
}

/** The branch checked out in `cwd`, or nothing when HEAD is detached or this is no repository. */
export function currentBranch(cwd: string): string | undefined {
  const name = git(cwd, ['symbolic-ref', '--short', '--quiet', 'HEAD'])?.trim();
  return name === undefined || name === '' ? undefined : name;
}

/**
 * Tracked files anywhere in the repository of `cwd` whose changes are not committed,
 * leaving out the board in `.clara`. Files git does not track are not counted: they are
 * often build output. Returns nothing when `cwd` is not in a repository.
 */
export function uncommittedFiles(cwd: string): string[] | undefined {
  const out = git(cwd, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=no',
    '--',
    ':/',
    ':(top,exclude).clara',
  ]);
  if (out === undefined) return undefined;
  const files: string[] = [];
  const entries = out.split('\0');
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index] as string;
    if (entry.length < 4) continue;
    files.push(entry.slice(3));
    // A rename or a copy is followed by the name the file had before.
    if (entry[0] === 'R' || entry[0] === 'C') index++;
  }
  return files;
}

/**
 * The folders a commit on `branch` in the checkout at `cwd` writes to: the checkout's own git
 * folder, the repository's objects, and the folders holding that branch's ref and its log,
 * which a worktree shares with the main checkout. For `clara/APP-1-x` that is
 * `refs/heads/clara`, so every other run branch is in reach too: landing checks the tip
 * against the commit that was handed in for that reason. Not the rest of the refs, nor the
 * hooks or the config directly. The checkout's own folder holds `commondir`, which could point
 * git at another config, so `worktreeChanged` is asked before git runs there again. The ref
 * and log folders are made when missing, as after `git gc` packs the ref. Nothing outside a
 * repository, or for a branch name that would lead out of the refs.
 */
export function commitFolders(cwd: string, branch: string): string[] | undefined {
  const parts = branch.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return undefined;
  const out = git(cwd, ['rev-parse', '--absolute-git-dir', '--git-common-dir']);
  const [own, common] = (out ?? '').split('\n').map((line) => line.trim());
  if (own === undefined || own === '' || common === undefined || common === '') return undefined;
  // Each is spelt as the system spells it, so the main checkout's own folder and the shared one
  // compare equal, and on Windows git's forward slashes and a temp folder's short names
  // (RUNNER~1) come out as the one path they are.
  let shared: string;
  let gitDir: string;
  try {
    shared = realpathSync.native(resolve(cwd, common));
    gitDir = realpathSync.native(resolve(own));
  } catch {
    return undefined;
  }
  const ref = dirname(join(shared, 'refs', 'heads', ...parts));
  const log = dirname(join(shared, 'logs', 'refs', 'heads', ...parts));
  try {
    mkdirSync(ref, { recursive: true });
    mkdirSync(log, { recursive: true });
  } catch {
    return undefined;
  }
  return [...new Set([gitDir, join(shared, 'objects'), ref, log])];
}

/**
 * The files git tracks in the folder `cwd` and below, or in `paths` there, by their paths from
 * `cwd` with `/`, as git writes them. The paths are read as written, never as patterns. Files
 * git ignores or does not track yet are not listed. Returns nothing when `cwd` is not in a
 * repository, or git refuses a path, as it does one outside the repository.
 */
export function trackedFiles(cwd: string, paths: readonly string[] = []): string[] | undefined {
  const out = git(cwd, ['--literal-pathspecs', 'ls-files', '-z', '--cached', '--', ...paths]);
  if (out === undefined) return undefined;
  return [...new Set(out.split('\0').filter((path) => path !== ''))];
}
