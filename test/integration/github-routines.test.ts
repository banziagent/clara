/**
 * The Action's `routines` mode (D14) as its scheduled workflow runs it: a fresh clone of a real
 * remote, the tickets the routines are due made, committed as the Actions bot and pushed. It
 * makes nothing twice: not on a second run, and not when someone else made the ticket and
 * pushed first.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const TOKEN = 'ghs_16C7e42F292c6912E7710c838347Ae178B4a';

function gitIn(dir: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: '2026-11-16T12:00:00Z',
      GIT_COMMITTER_DATE: '2026-11-16T12:00:00Z',
    },
  });
}

const ROUTINES = [
  {
    name: 'deps-audit',
    every: 'weekly:mon',
    title: 'Audit the dependencies',
    labels: ['security'],
  },
  { name: 'invoices', every: 'monthly:1', title: 'Send the invoices' },
];

/** A remote whose board has one ticket and, unless told otherwise, two routines. */
async function setup(routines: unknown[] = ROUTINES) {
  const s = cliSession({ git: true });
  const home = tempDir('clara-gh-routines-');
  const run = tempDir('clara-gh-routines-run-');
  await s.ok(['init', '--yes', '--key', 'APP'], { env: { CLARA_HOME: home } });
  await s.ok(['add', 'Sign in with email'], { env: { CLARA_HOME: home } });
  const file = join(s.dir, '.clara', 'config.json');
  writeFileSync(
    file,
    `${JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), routines }, null, 2)}\n`,
  );
  gitIn(s.dir, ['add', '-A']);
  gitIn(s.dir, ['commit', '-q', '-m', 'Track the work on a Clara board']);
  const remote = join(tempDir('clara-gh-routines-remote-'), 'ledger.git');
  gitIn(s.dir, ['init', '-q', '--bare', '-b', 'main', remote]);
  gitIn(s.dir, ['remote', 'add', 'origin', remote]);
  gitIn(s.dir, ['push', '-q', '-u', 'origin', 'main']);
  const outputs = join(run, 'output');
  const summary = join(run, 'summary.md');
  writeFileSync(outputs, '');
  writeFileSync(summary, '');
  let clones = 0;
  const clone = () => {
    clones += 1;
    const dir = join(run, `checkout-${clones}`);
    gitIn(run, ['clone', '-q', `file://${remote}`, dir]);
    return dir;
  };
  const env = (extra: Record<string, string> = {}) => ({
    CLARA_HOME: home,
    GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: 'acme/ledger',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_ACTOR: 'grace',
    GITHUB_TOKEN: TOKEN,
    GITHUB_STEP_SUMMARY: summary,
    GITHUB_OUTPUT: outputs,
    ...extra,
  });
  const action = (cwd: string, args: string[] = [], extra: Record<string, string> = {}) =>
    s.clara([...args, 'github', 'action', 'routines'], { cwd, env: env(extra) });
  const tickets = (dir: string) =>
    readdirSync(join(dir, '.clara', 'tickets'))
      .sort()
      .map((name) => readFileSync(join(dir, '.clara', 'tickets', name), 'utf8'));
  return { s, home, remote, clone, action, tickets, outputs, summary };
}

const remoteLog = (remote: string) =>
  gitIn(remote, ['log', '--format=%an %s', 'main']).trim().split('\n');

type Setup = Awaited<ReturnType<typeof setup>>;
type Ran = Awaited<ReturnType<Setup['action']>>;

describe('clara github action routines', { timeout: 60_000 }, () => {
  it('makes the tickets due, pushes them as the Actions bot, and makes them once', async () => {
    const g = await setup();
    const result = await g.action(g.clone());
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
    expect(result.out).toContain('APP-2 Audit the dependencies, for deps-audit (2026-11-16)');
    expect(result.out).toContain('APP-3 Send the invoices, for invoices (2026-11-01)');
    const [commit] = remoteLog(g.remote);
    expect(commit).toBe('github-actions[bot] clara: routines, APP-2, APP-3');
    const made = g.tickets(g.clone());
    expect(made[1]).toContain('origin: routine:deps-audit/2026-11-16');
    expect(made[1]).toContain('labels: [security]');
    expect(made[2]).toContain('origin: routine:invoices/2026-11-01');
    const sha = gitIn(g.remote, ['rev-parse', 'main']).trim();
    expect(readFileSync(g.outputs, 'utf8')).toBe(`committed=${sha}\ncreated=APP-2 APP-3\n`);
    expect(readFileSync(g.summary, 'utf8')).toContain(
      '- `APP-2` Audit the dependencies, for `deps-audit` (2026-11-16)',
    );

    const again = await g.action(g.clone(), ['--json']);
    expect(JSON.parse(again.out)).toMatchObject({ ran: true, committed: null, created: [] });
    expect(remoteLog(g.remote)).toHaveLength(3);
  });

  it('does nothing without routines, or on a checkout of another branch', async () => {
    const none = await setup([]);
    const empty = await none.action(none.clone());
    expect(empty.code).toBe(0);
    expect(empty.out).toContain('Nothing to do: the board has no routines.');

    const g = await setup();
    const checkout = g.clone();
    gitIn(checkout, ['switch', '-q', '-c', 'app-1-sign-in']);
    const other = await g.action(checkout, ['--json']);
    expect(JSON.parse(other.out)).toMatchObject({
      ran: false,
      why: "Nothing to do: routines are made on main, the board's base branch, and this checkout is on app-1-sign-in.",
      created: [],
    });
    expect(remoteLog(g.remote)).toHaveLength(2);
  });

  it('makes nothing twice when someone else made the ticket and pushed first', async () => {
    const g = await setup();
    const checkout = g.clone();
    // Between this run's checkout and its push, another run makes the same tickets and pushes.
    const theirs = g.clone();
    const mark = join(tempDir('clara-gh-routines-mark-'), 'pushed');
    const hook = join(checkout, '.git', 'hooks', 'pre-push');
    const first: Ran = await g.action(theirs);
    expect(first.code).toBe(0);
    gitIn(g.remote, ['update-ref', 'refs/heads/main', 'main~1']);
    writeFileSync(
      hook,
      [
        '#!/bin/sh',
        `if [ ! -e '${mark}' ]; then`,
        `  : > '${mark}'`,
        '  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE',
        `  git -C '${theirs}' push -q origin main`,
        'fi',
        '',
      ].join('\n'),
    );
    chmodSync(hook, 0o755);

    const result = await g.action(checkout);
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
    expect(result.out).toContain(
      'The push was refused, as someone pushed first; syncing again (2 of 3).',
    );
    expect(result.out).toContain('Nothing was due: every routine has its ticket.');
    const fresh = g.tickets(g.clone());
    expect(fresh).toHaveLength(3);
    expect(remoteLog(g.remote).filter((line) => line.includes('clara: routines'))).toHaveLength(1);
  });
});
