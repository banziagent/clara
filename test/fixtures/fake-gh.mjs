#!/usr/bin/env node
/**
 * A stand-in for GitHub's `gh`, for the tests of landing approved work: it answers
 * `gh --version` and `gh pr create` the way gh does, and reaches no network. It never ships:
 * it lives in test/fixtures, outside every published file.
 *
 * `FAKE_GH_MODE` says how `pr create` goes:
 *
 *   ok      prints the new pull request's address, as gh does, and exits 0 (the default)
 *   exists  says a pull request for the branch exists already, names it, and exits 1
 *   fail    says the request was refused, and exits 1
 *   broken  fails even `gh --version`, as a gh that does not start
 *
 * `pr view <ref> --json ...` answers with a pull request as gh does, shaped by:
 *
 *   FAKE_GH_PR_STATE   OPEN (the default), MERGED or CLOSED; GONE says there is no such one
 *   FAKE_GH_PR_HEAD    the commit its branch is at (default: 40 a's)
 *   FAKE_GH_CHECKS     passing (the default), failing, pending or none
 *   FAKE_GH_MERGED_BY  who merged it (default: octocat)
 *
 * `pr merge <ref> --squash --match-head-commit <sha>` merges when the commit is the head, and
 * exits 1 otherwise, or always with FAKE_GH_MERGE=fail.
 *
 * `FAKE_GH_LOG`, when set, is a file each call adds one JSON line to: the arguments, the body
 * read from stdin, the variables Clara set for gh, and whether it was given a token, never
 * the token itself.
 */
import { appendFileSync, readFileSync } from 'node:fs';

const mode = process.env.FAKE_GH_MODE ?? 'ok';
const args = process.argv.slice(2);

function record(body) {
  if (process.env.FAKE_GH_LOG === undefined) return;
  const env = {
    GH_PROMPT_DISABLED: process.env.GH_PROMPT_DISABLED ?? null,
    GH_NO_UPDATE_NOTIFIER: process.env.GH_NO_UPDATE_NOTIFIER ?? null,
    GH_HOST: process.env.GH_HOST ?? null,
    GH_TOKEN: process.env.GH_TOKEN === undefined ? null : 'set',
  };
  appendFileSync(process.env.FAKE_GH_LOG, `${JSON.stringify({ args, body, env })}\n`);
}

if (args[0] === '--version') {
  record(null);
  if (mode === 'broken') {
    process.stderr.write('gh: cannot start\n');
    process.exit(1);
  }
  process.stdout.write('gh version 2.62.0 (fake)\n');
  process.exit(0);
}

if (args[0] === 'pr' && args[1] === 'create') {
  const at = args.indexOf('--body-file');
  const body = at >= 0 && args[at + 1] === '-' ? readFileSync(0, 'utf8') : null;
  record(body);
  const head = args[args.indexOf('--head') + 1];
  const base = args[args.indexOf('--base') + 1];
  if (mode === 'exists') {
    process.stderr.write(
      `a pull request for branch "${head}" into branch "${base}" already exists:\nhttps://github.com/acme/app/pull/3\n`,
    );
    process.exit(1);
  }
  if (mode === 'fail') {
    process.stderr.write('pull request create failed: HTTP 403: Resource not accessible\n');
    process.exit(1);
  }
  process.stdout.write('\nCreating pull request for a branch into main\n\n');
  process.stdout.write('https://github.com/acme/app/pull/7\n');
  process.exit(0);
}

const prState = process.env.FAKE_GH_PR_STATE ?? 'OPEN';
const prHead = process.env.FAKE_GH_PR_HEAD ?? 'a'.repeat(40);

/** The number a reference names: itself, or the last part of its address. */
function prNumber(ref) {
  return Number(String(ref).split('/').at(-1));
}

if (args[0] === 'pr' && args[1] === 'view') {
  record(null);
  if (prState === 'GONE') {
    process.stderr.write(`no pull requests found for ${args[2]}\n`);
    process.exit(1);
  }
  const checks = process.env.FAKE_GH_CHECKS ?? 'passing';
  const rollup = {
    passing: [
      { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { __typename: 'StatusContext', context: 'lint', state: 'SUCCESS' },
    ],
    failing: [
      { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' },
      { __typename: 'CheckRun', name: 'lint', status: 'IN_PROGRESS', conclusion: '' },
    ],
    pending: [
      { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { __typename: 'StatusContext', context: 'lint', state: 'PENDING' },
    ],
    none: [],
  }[checks];
  const number = prNumber(args[2]);
  const merged = prState === 'MERGED';
  process.stdout.write(
    `${JSON.stringify({
      number,
      url: `https://github.com/acme/app/pull/${number}`,
      state: prState,
      headRefOid: prHead,
      mergedAt: merged ? '2026-11-25T10:00:00Z' : null,
      mergedBy: merged ? { login: process.env.FAKE_GH_MERGED_BY ?? 'octocat' } : null,
      statusCheckRollup: rollup,
    })}\n`,
  );
  process.exit(0);
}

if (args[0] === 'pr' && args[1] === 'merge') {
  record(null);
  const head = args[args.indexOf('--match-head-commit') + 1];
  if (process.env.FAKE_GH_MERGE === 'fail') {
    process.stderr.write('GraphQL: Pull request is not mergeable (mergePullRequest)\n');
    process.exit(1);
  }
  if (head !== prHead) {
    process.stderr.write('GraphQL: Head branch was modified. Review and try the merge again.\n');
    process.exit(1);
  }
  process.stdout.write(`✓ Squashed and merged pull request #${prNumber(args[2])}\n`);
  process.exit(0);
}

record(null);
process.stderr.write(`fake gh: unknown command ${args.join(' ')}\n`);
process.exit(1);
