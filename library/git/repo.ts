/**
 * The few questions Clara asks git about a checkout: which commit and branch it is on, and
 * whether files outside `.clara` have changes that are not committed. Each runs the `git`
 * program with fixed arguments; nothing from the repository's config is run.
 */
import { execFileSync } from 'node:child_process';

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
