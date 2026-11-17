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

record(null);
process.stderr.write(`fake gh: unknown command ${args.join(' ')}\n`);
process.exit(1);
