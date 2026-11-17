/**
 * Reading what sync needs from git (D-129): branches, the commits that name a ticket, and how
 * a commit reached the base branch. Fixed arguments, never a shell, nothing fetched: what this
 * checkout has, local or fetched before, is what counts. A key is checked before it reaches
 * git, so it can only ever be letters and digits in a pattern.
 */
import {
  COMMITS_READ,
  type GitBranch,
  type GitCommit,
  type GitHistory,
  MESSAGE_CHARS,
} from '../model/history.js';
import { runGit } from './exec.js';

const KEY = /^[A-Z][A-Z0-9]{1,7}$/;
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** The unit separator: between a commit's fields. Records end in NUL, which no message holds. */
const US = '\x1f';
const FORMAT = ['%H', '%an', '%ae', '%cn', '%ce', '%cI', '%B'].join('%x1f');
/** Output read for one list of commits: a long history's messages, never all of memory. */
const OUTPUT = 128 * 1024 * 1024;

function isoTime(text: string | undefined): string | undefined {
  const ms = Date.parse(text ?? '');
  // To the second, as the board writes every time.
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Commits as `git log -z --format=FORMAT` writes them; a record it cannot read is left out. */
export function parseCommits(out: string): GitCommit[] {
  const commits: GitCommit[] = [];
  for (const record of out.split('\0')) {
    const fields = record.replace(/^\n/, '').split(US);
    if (fields.length < 7) continue;
    const [sha = '', authorName = '', authorEmail = '', name = '', email = '', date] = fields;
    const at = isoTime(date);
    if (!SHA.test(sha) || at === undefined) continue;
    commits.push({
      sha,
      // The message is last, so a separator inside it stays part of it.
      message: fields.slice(6).join(US).trimEnd().slice(0, MESSAGE_CHARS),
      author: { name: authorName, email: authorEmail },
      committer: { name, email },
      at,
    });
  }
  return commits;
}

function log(root: string, refs: readonly string[], key: string): GitCommit[] | undefined {
  if (!KEY.test(key)) return undefined;
  const ran = runGit(
    root,
    [
      'log',
      '-z',
      `--format=${FORMAT}`,
      `--max-count=${COMMITS_READ}`,
      // A cheap first pass: git keeps the commits whose message holds the key and a number.
      `--grep=${key}-[1-9]`,
      ...refs,
      '--',
    ],
    { maxBuffer: OUTPUT },
  );
  return ran.ok ? parseCommits(ran.stdout) : undefined;
}

/**
 * The commits `head` has that `base` lacks, newest first: those of a pull request, for the
 * Action to find the tickets it closes in. Undefined when this checkout lacks either commit, as
 * a shallow clone does.
 */
export function commitsBetween(root: string, base: string, head: string): GitCommit[] | undefined {
  if (!SHA.test(base) || !SHA.test(head)) return undefined;
  const ran = runGit(
    root,
    ['log', '-z', `--format=${FORMAT}`, `--max-count=${COMMITS_READ}`, `${base}..${head}`, '--'],
    { maxBuffer: OUTPUT },
  );
  return ran.ok ? parseCommits(ran.stdout) : undefined;
}

/** The refs the base branch has here: fetched first, as the one everyone shares, then local. */
export function baseRefs(root: string, base: string): string[] {
  return [`refs/remotes/origin/${base}`, `refs/heads/${base}`].filter(
    (ref) => runGit(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).ok,
  );
}

function commitOf(root: string, sha: string): GitCommit | undefined {
  const ran = runGit(root, ['log', '-z', '-1', `--format=${FORMAT}`, sha, '--']);
  return ran.ok ? parseCommits(ran.stdout)[0] : undefined;
}

function isAncestor(root: string, sha: string, of: string): boolean {
  return runGit(root, ['merge-base', '--is-ancestor', sha, of]).ok;
}

/**
 * The commit on `ref`'s first-parent line that brought `sha` in. Along that line each commit
 * holds the ones before it, so the first to hold `sha` is found by halving: a few git calls
 * however long the history is.
 */
function landingOn(
  root: string,
  lines: Map<string, string[]>,
  ref: string,
  sha: string,
): string | undefined {
  if (!isAncestor(root, sha, ref)) return undefined;
  let line = lines.get(ref);
  if (line === undefined) {
    const ran = runGit(root, ['rev-list', '--first-parent', ref, '--'], { maxBuffer: OUTPUT });
    if (!ran.ok) return undefined;
    line = ran.stdout.split('\n').filter((entry) => SHA.test(entry));
    lines.set(ref, line);
  }
  if (line.includes(sha)) return sha;
  // Newest first: find the oldest commit of the line that holds sha.
  let holds = 0;
  let lacks = line.length;
  while (lacks - holds > 1) {
    const middle = Math.floor((holds + lacks) / 2);
    if (isAncestor(root, sha, line[middle] as string)) holds = middle;
    else lacks = middle;
  }
  return line[holds];
}

/** Reads the checkout at `root`. */
export function gitHistory(root: string): GitHistory {
  // Each base ref's first-parent line, read once for every commit asked about.
  const lines = new Map<string, string[]>();
  return {
    branches(): GitBranch[] | undefined {
      const ran = runGit(root, [
        'for-each-ref',
        '--format=%(refname)%1f%(committerdate:iso-strict)',
        'refs/heads',
        'refs/remotes',
      ]);
      if (!ran.ok) return undefined;
      const newest = new Map<string, string>();
      for (const row of ran.stdout.split('\n')) {
        const [ref = '', date] = row.split(US);
        const at = isoTime(date);
        let name: string | undefined;
        if (ref.startsWith('refs/heads/')) name = ref.slice('refs/heads/'.length);
        // refs/remotes/<remote>/<branch>; a remote's HEAD names no branch of its own.
        else if (ref.startsWith('refs/remotes/')) name = ref.split('/').slice(3).join('/');
        if (name === undefined || name === '' || name === 'HEAD' || at === undefined) continue;
        const was = newest.get(name);
        if (was === undefined || at > was) newest.set(name, at);
      }
      return [...newest]
        .map(([name, at]) => ({ name, at }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    naming(key) {
      return log(root, ['--branches', '--remotes'], key);
    },
    onBase(base, key) {
      const refs = baseRefs(root, base);
      return refs.length === 0 ? [] : log(root, refs, key);
    },
    landing(base, sha) {
      if (!SHA.test(sha)) return undefined;
      for (const ref of baseRefs(root, base)) {
        const landed = landingOn(root, lines, ref, sha);
        if (landed !== undefined) return commitOf(root, landed);
      }
      return undefined;
    },
  };
}
