#!/usr/bin/env node
/**
 * A command a board might start as a `custom` agent (D-108), as tools like aider are: it
 * takes its prompt as an argument, from a file or on stdin, prints plain text, commits, and
 * says how it went only by its exit code. `CUSTOM_AGENT_MODE` picks what it does:
 *
 *   succeed     writes work/<ticket>.txt, commits it, and exits 0
 *   fix         its first call commits work the test repository's check refuses ("broken");
 *               its next call fixes it
 *   question    prints a question as its last line and exits 3, as its run's rules ask
 *   crash       prints an error to stderr and exits 1
 *   idle        exits 0 having done nothing
 *   dirty       writes the work file and stages it, but never commits it, and exits 0
 *
 * Each call appends a line to `CUSTOM_AGENT_LOG`: its arguments, its stdin, the prompt it
 * read and the Clara variables it was given.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const mode = process.env.CUSTOM_AGENT_MODE ?? 'succeed';
const log = process.env.CUSTOM_AGENT_LOG;
const ticket = process.env.CLARA_TICKET ?? 'NONE';
const cwd = process.cwd();
const args = process.argv.slice(2);

let stdin = '';
try {
  stdin = readFileSync(0, 'utf8');
} catch {
  // No stdin given.
}
const fileArg = args.indexOf('--file');
const prompt =
  fileArg >= 0
    ? readFileSync(args[fileArg + 1], 'utf8')
    : args.includes('--message')
      ? args[args.indexOf('--message') + 1]
      : stdin;

const calls = log !== undefined && existsSync(log) ? readFileSync(log, 'utf8').split('\n').length : 1;
if (log !== undefined) {
  appendFileSync(
    log,
    `${JSON.stringify({
      call: calls,
      args,
      stdin,
      prompt,
      actor: process.env.CLARA_ACTOR ?? null,
      run: process.env.CLARA_RUN ?? null,
    })}\n`,
  );
}

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Custom agent',
  GIT_AUTHOR_EMAIL: 'custom-agent@example.invalid',
  GIT_COMMITTER_NAME: 'Custom agent',
  GIT_COMMITTER_EMAIL: 'custom-agent@example.invalid',
};
const git = (...rest) => execFileSync('git', rest, { cwd, env: gitEnv, encoding: 'utf8' });

function write(text, commit = true) {
  mkdirSync(join(cwd, 'work'), { recursive: true });
  writeFileSync(join(cwd, 'work', `${ticket}.txt`), `${text}\n`);
  console.log(`\u001b[32mWrote\u001b[0m work/${ticket}.txt`);
  git('add', 'work');
  if (!commit) return;
  git('commit', '-q', '-m', `${ticket}: ${text}`);
  console.log(`Committed it as "${ticket}: ${text}".`);
}

switch (mode) {
  case 'succeed':
    write('the work');
    break;
  case 'fix':
    write(calls === 1 ? 'broken' : 'the work');
    break;
  case 'question':
    console.log('Reading the ticket.');
    console.log('Who gets the extra cent when a bill does not split evenly?');
    process.exit(3);
    break;
  case 'crash':
    console.error('TypeError: crashed on purpose');
    process.exit(1);
    break;
  case 'idle':
    console.log('Nothing to do.');
    break;
  case 'dirty':
    write('the work', false);
    break;
  default:
    console.error(`unknown CUSTOM_AGENT_MODE: ${mode}`);
    process.exit(2);
}
