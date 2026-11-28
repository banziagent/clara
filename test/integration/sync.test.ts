/**
 * `clara sync` against real git repositories (D12, D-129): pull requests merged with a merge
 * commit, squashed on GitHub's website and fast-forwarded; a base branch only fetched; a
 * teammate's work pulled and the board pushed; and what it refuses, says and leaves alone.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { boardSyncer } from '../../cli/sync.js';
import { systemEnv } from '../../library/env.js';
import { brainPull } from '../../library/ops/brain.js';
import { execute, type Session } from '../../library/ops/engine.js';
import { diskLocalStore, diskStorage } from '../../library/storage/fs.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { testServer } from '../helpers/server.js';
import { tempDir } from '../helpers/tmp.js';

interface Person {
  name: string;
  email: string;
}

const GRACE: Person = { name: 'Grace Hopper', email: 'grace@example.com' };
const WEB_FLOW: Person = { name: 'GitHub', email: 'noreply@github.com' };

/** Git in `dir` as someone, at a time after the board's fixed clock made its tickets. */
function gitAs(
  dir: string,
  args: readonly string[],
  as: { author?: Person; committer?: Person; at?: string } = {},
): string {
  const at = as.at ?? '2026-11-16T12:00:00Z';
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: at,
      GIT_COMMITTER_DATE: at,
      ...(as.author !== undefined && {
        GIT_AUTHOR_NAME: as.author.name,
        GIT_AUTHOR_EMAIL: as.author.email,
      }),
      ...(as.committer !== undefined && {
        GIT_COMMITTER_NAME: as.committer.name,
        GIT_COMMITTER_EMAIL: as.committer.email,
      }),
    },
  });
}

/** A teammate's clone of `remote`, committing as `who`. */
function cloneAs(remote: string, dir: string, who: Person): void {
  gitAs(join(dir, '..'), ['clone', '-q', remote, dir]);
  gitAs(dir, ['config', 'user.name', who.name]);
  gitAs(dir, ['config', 'user.email', who.email]);
  gitAs(dir, ['config', 'commit.gpgsign', 'false']);
}

interface Board {
  s: CliSession;
  env: Record<string, string>;
  home: string;
  sync(...args: string[]): ReturnType<CliSession['clara']>;
  status(id: string): string;
  events(kind: string): { actor: string; ticket?: string; data?: Record<string, unknown> }[];
  head(): string;
}

/** A repository with a committed board of two tickets: APP-1 and APP-2. */
async function board(): Promise<Board> {
  const s = cliSession({ git: true });
  s.git('config', 'commit.gpgsign', 'false');
  const home = tempDir('clara-sync-');
  const env = { CLARA_HOME: home };
  await s.ok(['init', '--yes', '--key', 'APP'], { env });
  await s.ok(['add', 'Sign in with email'], { env });
  await s.ok(['add', 'Reset a password'], { env });
  gitAs(s.dir, ['add', '-A']);
  gitAs(s.dir, ['commit', '-q', '-m', 'Track the work on a Clara board']);
  return {
    s,
    env,
    home,
    sync: (...args) => s.clara(['sync', ...args], { env }),
    status: (id) => /^status: (\S+)$/m.exec(s.file(`tickets/${id}.md`))?.[1] ?? '',
    events: (kind) =>
      s
        .file('activity/2026-11.jsonl')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line))
        .filter((event) => event.kind === kind),
    head: () => s.git('rev-parse', 'HEAD').trim(),
  };
}

/** A branch off the current one with a commit per message, each adding a file. */
function branchWith(dir: string, branch: string, messages: readonly string[], as = {}): void {
  gitAs(dir, ['switch', '-q', '-c', branch]);
  messages.forEach((message, n) => {
    const file = `${branch.replace(/[^a-z0-9]/gi, '-')}-${n}.txt`;
    writeFileSync(join(dir, file), `${message}\n`);
    gitAs(dir, ['add', '--', file]);
    gitAs(dir, ['commit', '-q', '-m', message], as);
  });
}

// Each test makes repositories and runs git a few dozen times.
describe('clara sync', { timeout: 60_000 }, () => {
  it('links a merged pull request to its tickets and closes the one it fixes, as the merger', async () => {
    const b = await board();
    branchWith(b.s.dir, 'app-1-sign-in', ['APP-1: the sign-in form', 'Send the link, refs APP-2']);
    gitAs(b.s.dir, ['switch', '-q', 'main']);
    gitAs(
      b.s.dir,
      [
        'merge',
        '-q',
        '--no-ff',
        'app-1-sign-in',
        '-m',
        'Merge pull request #4 from ada/app-1-sign-in',
        '-m',
        'Fixes APP-1',
      ],
      { author: GRACE, committer: GRACE },
    );
    const merge = b.head();

    const result = await b.sync();
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain('Nothing to pull: this branch tracks no remote branch.');
    expect(result.out).toContain(
      `APP-1: done, merged by grace-hopper in ${merge.slice(0, 7)}; 2 commits linked; branch app-1-sign-in`,
    );
    expect(result.out).toContain('APP-2: 1 commit linked');
    expect(b.status('APP-1')).toBe('done');
    expect(b.status('APP-2')).toBe('todo');

    // The merge's own message closes the ticket, so it is both the commit and the landing.
    const [moved] = b.events('moved').filter((event) => event.ticket === 'APP-1');
    expect(moved).toMatchObject({
      actor: 'grace-hopper',
      data: { from: 'todo', to: 'done', via: 'merge', commit: merge },
    });
    expect(moved?.data).not.toHaveProperty('merge');
    const synced = b.events('synced');
    expect(synced.map((event) => [event.ticket, event.actor])).toEqual([
      ['APP-1', 'system'],
      ['APP-2', 'system'],
    ]);
    expect(synced[0]?.data?.branches).toEqual(['app-1-sign-in']);

    // The ticket shows the code linked to it.
    const shown = await b.s.ok(['show', 'APP-1'], { env: b.env });
    expect(shown).toContain('Branch  app-1-sign-in');
    expect(shown).toContain('Commits  2');
    expect(shown).toMatch(/^ {2}[0-9a-f]{7} {2}APP-1: the sign-in form +Ada Lovelace$/m);

    // The board's own commit, of the board only, says what changed.
    expect(b.s.git('log', '-1', '--format=%B').trim()).toBe(
      `clara: sync, APP-1 done\n\nAPP-1: done, merged by grace-hopper in ${merge.slice(0, 7)}; 2 commits linked; branch app-1-sign-in\nAPP-2: 1 commit linked`,
    );
    expect(b.s.git('show', '--name-only', '--format=', 'HEAD').trim().split('\n')).toEqual([
      '.clara/activity/2026-11.jsonl',
      '.clara/tickets/APP-1.md',
      '.clara/tickets/APP-2.md',
    ]);
  });

  it('records nothing and commits nothing when it runs again', async () => {
    const b = await board();
    branchWith(b.s.dir, 'app-2', ['fixes APP-2']);
    gitAs(b.s.dir, ['switch', '-q', 'main']);
    gitAs(b.s.dir, ['merge', '-q', '--ff-only', 'app-2']);
    expect((await b.sync()).code).toBe(0);
    const head = b.head();
    const log = b.s.file('activity/2026-11.jsonl');

    const again = await b.sync();
    expect(again.code).toBe(0);
    expect(again.out).toContain('Nothing new: the board already follows the repository.');
    expect(b.head()).toBe(head);
    expect(b.s.file('activity/2026-11.jsonl')).toBe(log);
  });

  it('credits the author of a pull request GitHub squashed on its website', async () => {
    const b = await board();
    branchWith(b.s.dir, 'grace/reset', ['the reset form', 'the email'], {
      author: GRACE,
      committer: GRACE,
    });
    gitAs(b.s.dir, ['switch', '-q', 'main']);
    gitAs(b.s.dir, ['merge', '-q', '--squash', 'grace/reset']);
    gitAs(b.s.dir, ['commit', '-q', '-m', 'Reset a password (#5)\n\nResolves APP-2'], {
      author: GRACE,
      committer: WEB_FLOW,
    });
    const squash = b.head();

    expect((await b.sync()).code).toBe(0);
    expect(b.status('APP-2')).toBe('done');
    const [moved] = b.events('moved');
    expect(moved?.actor).toBe('grace-hopper');
    // Made on the base branch itself: the closing commit is the one that landed.
    expect(moved?.data).toEqual({ from: 'todo', to: 'done', via: 'merge', commit: squash });
  });

  it('links a closing commit on a branch, and closes its ticket only once it is merged', async () => {
    const b = await board();
    branchWith(b.s.dir, 'app-1-sign-in', ['Fixes APP-1']);
    const result = await b.sync();
    expect(result.out).toContain('APP-1: 1 commit linked; branch app-1-sign-in');
    expect(b.status('APP-1')).toBe('todo');

    gitAs(b.s.dir, ['switch', '-q', 'main']);
    gitAs(b.s.dir, ['merge', '-q', '--ff-only', 'app-1-sign-in']);
    const merged = await b.sync();
    // Fast-forwarded: the commit is on the base branch's own line, made by Ada.
    expect(merged.out).toMatch(/APP-1: done, merged by ada-lovelace in [0-9a-f]{7}\n/);
    expect(b.status('APP-1')).toBe('done');
  });

  it('does not close again a ticket reopened after the merge that closed it', async () => {
    const b = await board();
    branchWith(b.s.dir, 'app-1', ['closes APP-1']);
    gitAs(b.s.dir, ['switch', '-q', 'main']);
    gitAs(b.s.dir, ['merge', '-q', '--ff-only', 'app-1']);
    await b.sync();
    expect(b.status('APP-1')).toBe('done');

    await b.s.ok(['move', 'APP-1', 'in_progress'], { env: b.env });
    const again = await b.sync();
    expect(again.out).toContain('Nothing new');
    expect(b.status('APP-1')).toBe('in_progress');
  });

  it('a dry run says what it would record, and changes neither the board nor git', async () => {
    const b = await board();
    branchWith(b.s.dir, 'app-1', ['Fixes APP-1']);
    gitAs(b.s.dir, ['switch', '-q', 'main']);
    gitAs(b.s.dir, ['merge', '-q', '--ff-only', 'app-1']);
    const head = b.head();
    const ticket = b.s.file('tickets/APP-1.md');

    const result = await b.sync('--dry-run');
    expect(result.code).toBe(0);
    expect(result.out).toContain('Sync would record:');
    expect(result.out).toMatch(/APP-1: done, merged by ada-lovelace/);
    expect(result.out).toContain('Nothing was recorded. Run clara sync to record it.');
    expect(b.s.file('tickets/APP-1.md')).toBe(ticket);
    expect(b.head()).toBe(head);
    expect(b.s.git('status', '--porcelain').trim()).toBe('');
  });

  it('commits only the board, leaving what else is staged as it was', async () => {
    const b = await board();
    branchWith(b.s.dir, 'app-1', ['APP-1: start']);
    writeFileSync(join(b.s.dir, 'notes.md'), 'half done\n');
    gitAs(b.s.dir, ['add', 'notes.md']);

    expect((await b.sync()).code).toBe(0);
    expect(b.s.git('show', '--name-only', '--format=', 'HEAD')).not.toContain('notes.md');
    expect(b.s.git('diff', '--cached', '--name-only').trim()).toBe('notes.md');
  });

  it('leaves the board uncommitted with --no-commit', async () => {
    const b = await board();
    branchWith(b.s.dir, 'app-1', ['APP-1: start']);
    const head = b.head();
    const result = await b.sync('--no-commit');
    expect(result.out).toContain("Left the board's changes in .clara uncommitted, as asked.");
    expect(b.head()).toBe(head);
    expect(b.s.git('status', '--porcelain', '--', '.clara')).toContain('activity/2026-11.jsonl');
  });

  it("runs git's hooks with CLARA_SYNCING set, so Clara's own hooks can leave its commit alone", async () => {
    const b = await board();
    branchWith(b.s.dir, 'app-1', ['APP-1: start']);
    const seen = join(b.home, 'hook-saw');
    const hook = join(b.s.dir, '.git', 'hooks', 'post-commit');
    writeFileSync(hook, `#!/bin/sh\nprintf '%s' "$CLARA_SYNCING" > '${seen}'\n`);
    chmodSync(hook, 0o755);
    expect((await b.sync()).code).toBe(0);
    expect(readFileSync(seen, 'utf8')).toBe('1');
  });

  it('reads the base branch as fetched, closing what a teammate merged there', async () => {
    const b = await board();
    const remote = join(b.home, 'origin.git');
    gitAs(b.s.dir, ['init', '-q', '--bare', '-b', 'main', remote]);
    gitAs(b.s.dir, ['remote', 'add', 'origin', remote]);
    gitAs(b.s.dir, ['push', '-q', '-u', 'origin', 'main']);
    // A teammate merges the reset work on their own clone and pushes it.
    const theirs = join(b.home, 'theirs');
    cloneAs(remote, theirs, GRACE);
    branchWith(theirs, 'app-2-reset', ['the reset form'], { author: GRACE, committer: GRACE });
    gitAs(theirs, ['switch', '-q', 'main']);
    gitAs(
      theirs,
      ['merge', '-q', '--no-ff', 'app-2-reset', '-m', 'Merge app-2-reset\n\nFixes APP-2'],
      {
        author: GRACE,
        committer: GRACE,
      },
    );
    gitAs(theirs, ['push', '-q', 'origin', 'main']);

    // Here, on a branch of our own: main is behind, origin/main is not.
    branchWith(b.s.dir, 'app-1-sign-in', ['APP-1: the form']);
    gitAs(b.s.dir, ['fetch', '-q', 'origin']);
    const result = await b.sync('--no-pull', '--no-commit');
    expect(result.code, result.err).toBe(0);
    // Their branch was never pushed, so the merge that names APP-2 is all that is known here.
    expect(result.out).toMatch(
      /^ {2}APP-2: done, merged by grace-hopper in [0-9a-f]{7}; 1 commit linked$/m,
    );
    expect(b.status('APP-2')).toBe('done');
  });

  it('pulls before it reads, and pushes the board with --push', async () => {
    const b = await board();
    const remote = join(b.home, 'origin.git');
    gitAs(b.s.dir, ['init', '-q', '--bare', '-b', 'main', remote]);
    gitAs(b.s.dir, ['remote', 'add', 'origin', remote]);
    gitAs(b.s.dir, ['push', '-q', '-u', 'origin', 'main']);
    const theirs = join(b.home, 'theirs');
    cloneAs(remote, theirs, GRACE);
    writeFileSync(join(theirs, 'reset.ts'), 'export {};\n');
    gitAs(theirs, ['add', 'reset.ts']);
    gitAs(theirs, ['commit', '-q', '-m', 'fix APP-2: the reset link'], {
      author: GRACE,
      committer: GRACE,
    });
    gitAs(theirs, ['push', '-q', 'origin', 'main']);

    const result = await b.sync('--push');
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain('Pulled from origin/main.');
    expect(result.out).toContain('Pushed to origin/main.');
    expect(b.status('APP-2')).toBe('done');
    expect(gitAs(b.s.dir, ['--git-dir', remote, 'log', '-1', '--format=%s', 'main']).trim()).toBe(
      'clara: sync, APP-2 done',
    );
  });

  it('only ever fast-forwards, and says how to go on when the branches moved apart', async () => {
    const b = await board();
    const remote = join(b.home, 'origin.git');
    gitAs(b.s.dir, ['init', '-q', '--bare', '-b', 'main', remote]);
    gitAs(b.s.dir, ['remote', 'add', 'origin', remote]);
    gitAs(b.s.dir, ['push', '-q', '-u', 'origin', 'main']);
    const theirs = join(b.home, 'theirs');
    cloneAs(remote, theirs, GRACE);
    writeFileSync(join(theirs, 'theirs.txt'), 'theirs\n');
    gitAs(theirs, ['add', 'theirs.txt']);
    gitAs(theirs, ['commit', '-q', '-m', 'their work']);
    gitAs(theirs, ['push', '-q', 'origin', 'main']);
    writeFileSync(join(b.s.dir, 'mine.txt'), 'mine\n');
    gitAs(b.s.dir, ['add', 'mine.txt']);
    gitAs(b.s.dir, ['commit', '-q', '-m', 'APP-1: my work']);
    const head = b.head();

    const refused = await b.sync();
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('Pulling from origin/main failed');
    expect(refused.err).toContain('`--no-pull` syncs what is here');
    expect(b.head()).toBe(head);
    expect(b.events('synced')).toEqual([]);

    const here = await b.sync('--no-pull');
    expect(here.code, here.err).toBe(0);
    expect(here.out).toContain('APP-1: 1 commit linked');
  });

  /** A remote with this board on it, and Grace's clone of it. */
  function shared(b: Board): string {
    const remote = join(b.home, 'origin.git');
    gitAs(b.s.dir, ['init', '-q', '--bare', '-b', 'main', remote]);
    gitAs(b.s.dir, ['remote', 'add', 'origin', remote]);
    gitAs(b.s.dir, ['push', '-q', '-u', 'origin', 'main']);
    const theirs = join(b.home, 'theirs');
    cloneAs(remote, theirs, GRACE);
    return theirs;
  }

  /** Grace changes the board in her clone with Clara, and pushes it. */
  async function theyChange(b: Board, theirs: string, args: string[]): Promise<void> {
    await b.s.ok(args, { cwd: theirs, env: b.env });
    gitAs(theirs, ['add', '-A']);
    gitAs(theirs, ['commit', '-q', '-m', 'clara: board'], { author: GRACE, committer: GRACE });
    gitAs(theirs, ['push', '-q', 'origin', 'main']);
  }

  it("carries the board's waiting changes across the pull, keeping both sides' activity", async () => {
    const b = await board();
    const theirs = shared(b);
    await theyChange(b, theirs, ['comment', 'APP-2', 'The reset mail needs the new footer']);
    // Here, a change that waits uncommitted, in the same month's activity log.
    await b.s.ok(['comment', 'APP-1', 'Postmark is wired up'], { env: b.env });

    const result = await b.sync();
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain('Pulled from origin/main.');
    const texts = b.events('commented').map((event) => event.data?.text);
    expect(texts).toEqual(
      expect.arrayContaining(['The reset mail needs the new footer', 'Postmark is wired up']),
    );
    expect(gitAs(b.s.dir, ['stash', 'list'])).toBe('');
    expect(gitAs(b.s.dir, ['status', '--porcelain'])).toBe('');
  });

  it('stops with the files to settle when the pulled board and the waiting one clash', async () => {
    const b = await board();
    const theirs = shared(b);
    await theyChange(b, theirs, ['edit', 'APP-1', '--title', 'Sign in with a magic link']);
    await b.s.ok(['edit', 'APP-1', '--title', 'Sign in with a one-time code'], { env: b.env });
    const head = b.head();

    const clash = await b.sync();
    expect(clash.code).toBe(1);
    expect(clash.err).toContain('both changed .clara/tickets/APP-1.md');
    expect(clash.err).toContain('run `git stash drop`, then `clara sync` again');
    // Git kept the waiting changes, and nothing was committed over the conflict.
    expect(gitAs(b.s.dir, ['stash', 'list']).split('\n').filter(Boolean)).toHaveLength(1);
    expect(b.head()).not.toBe(head);
    expect(gitAs(b.s.dir, ['log', '-1', '--format=%s'])).toBe('clara: board\n');
  });

  it("never stashes a person's own work: with changes outside .clara the pull stays plain", async () => {
    const b = await board();
    const theirs = shared(b);
    await theyChange(b, theirs, ['comment', 'APP-2', 'The reset mail needs the new footer']);
    await b.s.ok(['comment', 'APP-1', 'Postmark is wired up'], { env: b.env });
    writeFileSync(join(b.s.dir, 'notes.txt'), 'half a thought\n');
    gitAs(b.s.dir, ['add', 'notes.txt']);
    const head = b.head();

    const refused = await b.sync();
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('Pulling from origin/main failed');
    expect(b.head()).toBe(head);
    expect(gitAs(b.s.dir, ['stash', 'list'])).toBe('');
    expect(gitAs(b.s.dir, ['status', '--porcelain', '--', 'notes.txt'])).toBe('A  notes.txt\n');
  });

  it('says there is nowhere to push when the branch tracks no remote one', async () => {
    const b = await board();
    branchWith(b.s.dir, 'app-1', ['APP-1: start']);
    const result = await b.sync('--push');
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('There is nowhere to push');
    // What it recorded before the push stays recorded and committed.
    expect(b.s.git('log', '-1', '--format=%s').trim()).toBe('clara: sync, links on APP-1');
  });

  it('records on the main checkout from a linked worktree, and leaves committing to it', async () => {
    const b = await board();
    const tree = join(b.home, 'tree');
    gitAs(b.s.dir, ['worktree', 'add', '-q', '-b', 'app-1-sign-in', tree]);
    writeFileSync(join(tree, 'form.ts'), 'export {};\n');
    gitAs(tree, ['add', 'form.ts']);
    gitAs(tree, ['commit', '-q', '-m', 'APP-1: the form']);
    const head = b.head();
    const treeLog = readFileSync(join(tree, '.clara', 'activity', '2026-11.jsonl'), 'utf8');

    const result = await b.s.clara(['sync'], { env: b.env, cwd: tree });
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain('APP-1: 1 commit linked; branch app-1-sign-in');
    expect(result.out).toContain('The board is in the main checkout');
    expect(b.head()).toBe(head);
    expect(b.events('synced')).toHaveLength(1);
    // The worktree's copy of the board, as committed, is not the board.
    expect(readFileSync(join(tree, '.clara', 'activity', '2026-11.jsonl'), 'utf8')).toBe(treeLog);
  });

  it('writes what it did as JSON', async () => {
    const b = await board();
    branchWith(b.s.dir, 'app-1', ['Fixes APP-1']);
    gitAs(b.s.dir, ['switch', '-q', 'main']);
    gitAs(b.s.dir, ['merge', '-q', '--ff-only', 'app-1']);
    const result = await b.sync('--json');
    expect(result.code, result.err).toBe(0);
    const output = JSON.parse(result.out);
    expect(output).toMatchObject({
      dry_run: false,
      pulled: null,
      pushed: null,
      tickets: [{ id: 'APP-1', branches: ['app-1'], closed: { by: 'ada-lovelace', from: 'todo' } }],
    });
    expect(output.committed).toBe(b.head());
  });

  it('says what to do outside a git checkout', async () => {
    const s = cliSession();
    const env = { CLARA_HOME: tempDir('clara-sync-') };
    await s.ok(['init', '--yes', '--key', 'APP'], { env });
    const result = await s.clara(['sync'], { env });
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('this board is not in a git checkout Clara can read');
  });
});

// The brain's Refresh on the board (D-165): the same fast-forward pull, and nothing else.
describe('the board pulls the team’s changes', { timeout: 60_000 }, () => {
  it('pulls a teammate’s note, and says when there is nothing to pull from', async () => {
    const b = await board();
    expect(boardSyncer(b.s.dir)()).toEqual({
      pulled: false,
      note: 'Nothing to pull: this branch tracks no remote branch.',
    });
    const remote = join(b.home, 'origin.git');
    gitAs(b.s.dir, ['init', '-q', '--bare', '-b', 'main', remote]);
    gitAs(b.s.dir, ['remote', 'add', 'origin', remote]);
    gitAs(b.s.dir, ['push', '-q', '-u', 'origin', 'main']);
    const theirs = join(b.home, 'theirs');
    cloneAs(remote, theirs, GRACE);
    mkdirSync(join(theirs, '.clara', 'people'), { recursive: true });
    writeFileSync(join(theirs, '.clara', 'people', 'grace.md'), '# Grace\n\nOwns [[APP-2]].\n');
    gitAs(theirs, ['add', '-A']);
    gitAs(theirs, ['commit', '-q', '-m', 'A note on Grace'], { author: GRACE, committer: GRACE });
    gitAs(theirs, ['push', '-q', 'origin', 'main']);
    // A comment waits uncommitted here, and is carried across the pull.
    await b.s.ok(['comment', 'APP-1', 'Postmark is wired up'], { env: b.env });

    const synced = boardSyncer(b.s.dir)();
    expect(synced).toMatchObject({
      pulled: true,
      from: 'origin/main',
      pushed: 'origin/main',
      committed: b.head(),
    });
    expect(synced.files).toBeGreaterThan(0);
    expect(synced.note).toMatch(
      /^Pulled from origin\/main\. Committed \d+ board files?\. Pushed to origin\/main\.$/,
    );
    expect(b.s.file('people/grace.md')).toContain('Owns [[APP-2]]');
    expect(b.events('commented')).toHaveLength(1);
    // The comment reached the remote, in a commit of the board's alone.
    gitAs(theirs, ['pull', '-q', '--ff-only']);
    expect(readFileSync(join(theirs, '.clara', 'activity', '2026-11.jsonl'), 'utf8')).toContain(
      'Postmark is wired up',
    );
    expect(b.s.git('status', '--porcelain', '--', '.clara').trim()).toBe('');

    // A commit of the person's own is theirs to push: Sync commits the board and stops there.
    writeFileSync(join(b.s.dir, 'app.js'), 'export {};\n');
    gitAs(b.s.dir, ['add', 'app.js']);
    gitAs(b.s.dir, ['commit', '-q', '-m', 'Some code']);
    await b.s.ok(['comment', 'APP-2', 'Started on it'], { env: b.env });
    const held = boardSyncer(b.s.dir)();
    expect(held.pushed).toBeUndefined();
    expect(held.committed).toBe(b.head());
    expect(held.note).toContain('the push is yours');
    expect(b.s.git('rev-list', '--count', '@{upstream}..HEAD').trim()).toBe('2');

    // The server answers brain.pull with the puller, for a person only.
    const pull = async (caller: { session: Session; actor: string }, input: unknown) => {
      const checked = await execute(brainPull, caller.session, caller.actor, input);
      return { ...checked, value: boardSyncer(b.s.dir)() };
    };
    const dir = join(b.s.dir, '.clara');
    const local = {
      session: { storage: diskStorage(dir), local: diskLocalStore(dir), env: systemEnv() },
    };
    const served = await testServer(local, { pull }).op('brain.pull', {});
    expect(served.status).toBe(200);
    expect(served.body.value).toMatchObject({ pulled: true, from: 'origin/main' });
    const agent = await testServer(local, { actor: 'agent:claude', pull }).op('brain.pull', {});
    expect(agent.status).toBeGreaterThanOrEqual(400);
    // Without a puller, as on the hosted board, the answer says what to run instead.
    const plain = await testServer(local).op('brain.pull', {});
    expect(plain.body.value).toMatchObject({ pulled: false });
  });

  it('keeps a private board on this machine: init --private, Sync only pulls, and config shares it again', async () => {
    const s = cliSession({ git: true });
    s.git('config', 'commit.gpgsign', 'false');
    const env = { CLARA_HOME: tempDir('clara-private-') };
    writeFileSync(join(s.dir, '.gitignore'), 'node_modules/');
    const made = await s.ok(['init', '--yes', '--key', 'APP', '--private'], { env });
    expect(made).toContain('Added /.clara/ to .gitignore');
    expect(readFileSync(join(s.dir, '.gitignore'), 'utf8')).toBe(
      'node_modules/\n\n# The Clara board, kept on this machine (brain.private)\n/.clara/\n',
    );
    expect(JSON.parse(s.file('config.json')).brain).toEqual({ private: true });
    gitAs(s.dir, ['add', '-A']);
    gitAs(s.dir, ['commit', '-q', '-m', 'Ignore the board']);
    expect(s.git('ls-files', '--', '.clara').trim()).toBe('');

    await s.ok(['add', 'Sign in with email'], { env });
    const before = s.git('rev-parse', 'HEAD').trim();
    const synced = boardSyncer(s.dir)();
    expect(synced).toEqual({
      pulled: false,
      kept: true,
      note: 'The board is kept on this machine, so there is nothing to commit or push.',
    });
    expect(s.git('rev-parse', 'HEAD').trim()).toBe(before);

    const shared = await s.ok(['config', 'brain.private', 'false'], { env });
    expect(shared).toContain('Took /.clara/ out of .gitignore');
    expect(readFileSync(join(s.dir, '.gitignore'), 'utf8')).toBe('node_modules/\n');
    expect(boardSyncer(s.dir)()).toMatchObject({ pulled: false, files: expect.any(Number) });
    expect(s.git('ls-files', '--', '.clara').trim()).not.toBe('');
  });
});
