/**
 * The Action's `sync` mode (D12, D-133) as its workflow runs it after a push to the base
 * branch: a fresh clone of a real remote, the merge rules applied, the board committed as the
 * Actions bot and pushed. It does nothing for its own commit or another branch, and syncs
 * again when someone pushes first.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTIONS_BOT } from '../../cli/github/actions.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

interface Person {
  name: string;
  email: string;
}

const GRACE: Person = { name: 'Grace Hopper', email: 'grace@example.com' };
const TOKEN = 'ghs_16C7e42F292c6912E7710c838347Ae178B4a';

/** Git in `dir`, as `who` when given, at a time after the board's fixed clock. */
function gitIn(dir: string, args: readonly string[], who?: Person): string {
  const at = '2026-11-16T12:00:00Z';
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: at,
      GIT_COMMITTER_DATE: at,
      ...(who !== undefined && {
        GIT_AUTHOR_NAME: who.name,
        GIT_AUTHOR_EMAIL: who.email,
        GIT_COMMITTER_NAME: who.name,
        GIT_COMMITTER_EMAIL: who.email,
      }),
    },
  });
}

interface Setup {
  s: CliSession;
  home: string;
  remote: string;
  /** Merges a pull request into the remote's main, as Grace on GitHub's website. */
  merge(branch: string, message: string, closing: string): void;
  /** Clones the remote afresh, as each run's checkout does. */
  clone(depth?: number): string;
  action(
    cwd: string,
    extra?: Record<string, string | undefined>,
    args?: string[],
  ): ReturnType<CliSession['clara']>;
  status(dir: string, id: string): string;
  outputs: string;
  summary: string;
}

/** A remote whose board has APP-1 and APP-2 to do, and the clone a workflow checks out. */
async function setup(): Promise<Setup> {
  const s = cliSession({ git: true });
  const home = tempDir('clara-gh-sync-');
  const run = tempDir('clara-gh-sync-run-');
  const env = { CLARA_HOME: home };
  await s.ok(['init', '--yes', '--key', 'APP'], { env });
  await s.ok(['add', 'Sign in with email'], { env });
  await s.ok(['add', 'Reset a password'], { env });
  gitIn(s.dir, ['add', '-A']);
  gitIn(s.dir, ['commit', '-q', '-m', 'Track the work on a Clara board']);
  const remote = join(tempDir('clara-gh-sync-remote-'), 'ledger.git');
  gitIn(s.dir, ['init', '-q', '--bare', '-b', 'main', remote]);
  gitIn(s.dir, ['remote', 'add', 'origin', remote]);
  gitIn(s.dir, ['push', '-q', '-u', 'origin', 'main']);
  const outputs = join(run, 'output');
  const summary = join(run, 'summary.md');
  writeFileSync(outputs, '');
  writeFileSync(summary, '');
  let clones = 0;
  const clone = (depth?: number) => {
    clones += 1;
    const dir = join(run, `checkout-${clones}`);
    gitIn(run, [
      'clone',
      '-q',
      ...(depth === undefined ? [] : ['--depth', String(depth)]),
      `file://${remote}`,
      dir,
    ]);
    return dir;
  };
  return {
    s,
    home,
    remote,
    merge(branch, message, closing) {
      gitIn(s.dir, ['pull', '-q', '--ff-only']);
      gitIn(s.dir, ['switch', '-q', '-c', branch]);
      gitIn(s.dir, ['commit', '-q', '--allow-empty', '-m', message]);
      gitIn(s.dir, ['switch', '-q', 'main']);
      gitIn(
        s.dir,
        [
          'merge',
          '-q',
          '--no-ff',
          branch,
          '-m',
          `Merge pull request from ada/${branch}`,
          '-m',
          closing,
        ],
        GRACE,
      );
      gitIn(s.dir, ['push', '-q', 'origin', 'main']);
    },
    clone,
    action: (cwd, extra = {}, args = []) =>
      s.clara([...args, 'github', 'action', 'sync'], {
        cwd,
        env: {
          CLARA_HOME: home,
          GITHUB_ACTIONS: 'true',
          GITHUB_REPOSITORY: 'acme/ledger',
          GITHUB_EVENT_NAME: 'push',
          GITHUB_REF: 'refs/heads/main',
          GITHUB_ACTOR: 'grace',
          GITHUB_TOKEN: TOKEN,
          GITHUB_STEP_SUMMARY: summary,
          GITHUB_OUTPUT: outputs,
          ...extra,
        },
      }),
    status: (dir, id) =>
      /^status: (\S+)$/m.exec(
        readFileSync(join(dir, '.clara', 'tickets', `${id}.md`), 'utf8'),
      )?.[1] ?? '',
    outputs,
    summary,
  };
}

const remoteLog = (remote: string, format: string) =>
  gitIn(remote, ['log', '-3', `--format=${format}`, 'main'])
    .trim()
    .split('\n');

// Each test makes repositories and runs git a few dozen times.
describe('clara github action sync', { timeout: 60_000 }, () => {
  it('closes what a merged pull request fixes, and pushes the board as the Actions bot', async () => {
    const g = await setup();
    g.merge('app-1-sign-in', 'APP-1: the sign-in form', 'Fixes APP-1');
    const checkout = g.clone();
    const result = await g.action(checkout);
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
    expect(result.out).toContain('APP-1 is done, credited to grace-hopper.');
    const [board, merge] = remoteLog(g.remote, '%H %an <%ae> %s');
    expect(board).toMatch(
      new RegExp(
        `^[0-9a-f]{40} github-actions\\[bot\\] <${ACTIONS_BOT.email.replace(/[[\]+.]/g, '\\$&')}> clara: `,
      ),
    );
    expect(merge).toContain(
      'Grace Hopper <grace@example.com> Merge pull request from ada/app-1-sign-in',
    );
    const sha = board?.slice(0, 40) ?? '';
    expect(result.out).toContain(
      `Committed the board as ${sha.slice(0, 7)} and pushed it to main.`,
    );
    expect(g.status(g.clone(), 'APP-1')).toBe('done');
    expect(g.status(g.clone(), 'APP-2')).toBe('todo');
    expect(readFileSync(g.outputs, 'utf8')).toBe(`committed=${sha}\nclosed=APP-1\n`);
    expect(readFileSync(g.summary, 'utf8')).toContain(
      '- `APP-1` is done, credited to `grace-hopper`.',
    );
    // The token went to git in its environment only: nothing in the clone's settings holds it.
    expect(readFileSync(join(checkout, '.git', 'config'), 'utf8')).not.toMatch(/extraheader|ghs_/u);
  });

  it('gives the token to the pull and the push only, never to a commit and its hooks', async () => {
    const g = await setup();
    g.merge('app-1-sign-in', 'APP-1: the sign-in form', 'Fixes APP-1');
    const checkout = g.clone();
    const seen = join(tempDir('clara-gh-sync-hook-'), 'env.txt');
    const hook = join(checkout, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, `#!/bin/sh\nenv > "${seen}"\n`);
    chmodSync(hook, 0o755);
    // On a runner the step's environment is the process's, which every child inherits.
    const before = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = TOKEN;
    let result: Awaited<ReturnType<Setup['action']>>;
    try {
      result = await g.action(checkout);
    } finally {
      if (before === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = before;
    }
    expect(result.code, result.err).toBe(0);
    const env = readFileSync(seen, 'utf8');
    expect(env).toContain(`GIT_AUTHOR_NAME=${ACTIONS_BOT.name}`);
    expect(env).not.toContain('GIT_CONFIG_VALUE_0');
    expect(env).not.toContain(TOKEN);
    expect(env).not.toContain(Buffer.from(`x-access-token:${TOKEN}`).toString('base64'));
    expect(remoteLog(g.remote, '%an')[0]).toBe(ACTIONS_BOT.name);
  });

  it('does nothing for the board commit it made, or for a branch but the base', async () => {
    const g = await setup();
    g.merge('app-1-sign-in', 'APP-1: the sign-in form', 'Fixes APP-1');
    await g.action(g.clone());
    const before = remoteLog(g.remote, '%H')[0];

    // The push of the board commit, were it to start a run, finds its own commit on top.
    const own = await g.action(g.clone());
    expect(own.code).toBe(0);
    expect(own.out).toContain(
      `Nothing to do: ${before?.slice(0, 7)} is the board commit sync made itself.`,
    );
    const other = await g.action(g.clone(), { GITHUB_REF: 'refs/heads/app-2-reset' });
    expect(other.out).toContain(
      "Nothing to do: sync runs on pushes to main, the board's base branch, and this run is for refs/heads/app-2-reset.",
    );
    const json = await g.action(g.clone(), { GITHUB_REF: 'refs/tags/v1.0.0' }, ['--json']);
    expect(JSON.parse(json.out)).toMatchObject({ synced: false, committed: null, attempts: 0 });
    expect(remoteLog(g.remote, '%H')[0]).toBe(before);
  });

  it('commits nothing when the board already follows the repository', async () => {
    const g = await setup();
    // A person's board commit on top is not the bot's, so sync runs, and finds nothing new.
    const result = await g.action(g.clone());
    expect(result.code).toBe(0);
    expect(result.out).toContain('Nothing new: the board already follows the repository.');
    expect(readFileSync(g.outputs, 'utf8')).toBe('committed=\nclosed=\n');
    expect(remoteLog(g.remote, '%s')[0]).toBe('Track the work on a Clara board');
  });

  it('syncs again when someone pushes first, keeping their work', async () => {
    const g = await setup();
    g.merge('app-1-sign-in', 'APP-1: the sign-in form', 'Fixes APP-1');
    const checkout = g.clone();
    // Between this run's checkout and its push, Grace merges the reset work.
    const theirs = g.clone();
    gitIn(
      theirs,
      [
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'Merge pull request from ada/app-2-reset',
        '-m',
        'Closes APP-2',
      ],
      GRACE,
    );
    const mark = join(tempDir('clara-gh-sync-mark-'), 'pushed');
    const hook = join(checkout, '.git', 'hooks', 'pre-push');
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
    expect(result.out).toContain('APP-1 is done, credited to grace-hopper.');
    expect(result.out).toContain('APP-2 is done, credited to grace-hopper.');
    const [board, mine] = remoteLog(g.remote, '%an %s');
    expect(board).toMatch(/^github-actions\[bot\] clara: /u);
    expect(mine).toBe('Grace Hopper Merge pull request from ada/app-2-reset');
    const fresh = g.clone();
    expect([g.status(fresh, 'APP-1'), g.status(fresh, 'APP-2')]).toEqual(['done', 'done']);
    // One board commit on top, not one per attempt.
    expect(gitIn(g.remote, ['log', '--format=%an', 'main']).match(/github-actions/gu)).toHaveLength(
      1,
    );
  });

  it('gives up after a few refused pushes, saying why', async () => {
    const g = await setup();
    g.merge('app-1-sign-in', 'APP-1: the sign-in form', 'Fixes APP-1');
    const hook = join(g.remote, 'hooks', 'pre-receive');
    writeFileSync(hook, '#!/bin/sh\necho "main is protected" >&2\nexit 1\n');
    chmodSync(hook, 0o755);
    const result = await g.action(g.clone());
    expect(result.code).not.toBe(0);
    expect(result.out).toContain('syncing again (3 of 3)');
    expect(result.err).toContain('Pushing to origin/main failed:');
    expect(result.err).toContain('main is protected');
    expect(result.err).not.toContain(TOKEN);
  });

  it('warns that a shallow checkout can miss what a push closes', async () => {
    const g = await setup();
    g.merge('app-1-sign-in', 'APP-1: the sign-in form', 'Fixes APP-1');
    const result = await g.action(g.clone(1));
    expect(result.code).toBe(0);
    expect(result.out).toMatch(
      /^::warning::This checkout is shallow, so sync reads only the commits it has/mu,
    );
  });
});
