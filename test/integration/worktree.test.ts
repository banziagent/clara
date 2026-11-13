/**
 * Run worktrees against real git (D8): one per ticket under `CLARA_HOME`, on `clara/<id>-<slug>`
 * from the base branch, with the board's setup commands run once and only once trusted. The
 * person's checkout is never touched.
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commandsToTrust, trustStore } from '../../library/conductor/trust.js';
import {
  closeWorktree,
  isRunBranch,
  openWorktree,
  runBranch,
  worktreeFolder,
  worktreesOf,
} from '../../library/conductor/worktree.js';
import type { ClaraError } from '../../library/errors.js';
import {
  branchExists,
  commitsAhead,
  deleteBranch,
  listWorktrees,
  samePath,
  worktreeAt,
  worktreeChanged,
} from '../../library/git/worktree.js';
import { makeConfig } from '../helpers/factory.js';
import { removeDir, replaceFile, sharedTempDir, tempDir } from '../helpers/tmp.js';

const TICKET = { id: 'APP-1', title: 'Store the sign-in tokens' };
const BRANCH = 'clara/APP-1-store-the-sign-in-tokens';
const ENV = { ...process.env };

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** A repository with one commit on `main`, made once and copied for each test. */
let template = '';

beforeAll(() => {
  template = join(sharedTempDir(), 'template');
  mkdirSync(template);
  git(template, 'init', '-q', '-b', 'main');
  git(template, 'config', 'user.name', 'Ada Lovelace');
  git(template, 'config', 'user.email', 'ada@example.com');
  git(template, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(template, 'README.md'), '# app\n');
  git(template, 'add', '.');
  git(template, 'commit', '-q', '-m', 'start');
});

afterAll(() => removeDir(dirname(template)));

/** A copy of the template and a home for Clara, both thrown away after the test. */
function repo(name = 'app') {
  const dir = tempDir();
  const root = join(dir, name);
  cpSync(template, root, { recursive: true });
  return { dir, root, home: join(dir, 'home') };
}

function config(setup: string[] = [], base = 'main') {
  const made = makeConfig();
  return { ...made, conductor: { ...made.conductor, setup, base_branch: base } };
}

/** A command every platform's shell runs the same way. */
const node = (code: string) => `node -e "${code}"`;

async function refusal(promise: Promise<unknown>): Promise<ClaraError> {
  try {
    await promise;
  } catch (error) {
    return error as ClaraError;
  }
  throw new Error('expected a refusal');
}

describe('run branches', () => {
  it('are clara/<id>-<slug>, or clara/<id> when the title has nothing to slug', () => {
    expect(runBranch(TICKET)).toBe(BRANCH);
    expect(runBranch({ id: 'APP-2', title: '!!!' })).toBe('clara/APP-2');
  });

  it('are known as the ticket’s whatever its title was', () => {
    expect(isRunBranch(BRANCH, 'APP-1')).toBe(true);
    expect(isRunBranch('clara/APP-1', 'APP-1')).toBe(true);
    expect(isRunBranch('clara/APP-12-other', 'APP-1')).toBe(false);
    expect(isRunBranch('feature/APP-1-x', 'APP-1')).toBe(false);
  });
});

describe('worktree folders', () => {
  it('are named for the repository and kept apart for two clones with one name', () => {
    const one = repo('app');
    const two = repo('app');
    expect(worktreesOf(one.home, one.root)).toMatch(/[/\\]worktrees[/\\]app-[0-9a-f]{10}$/);
    expect(worktreesOf(one.home, one.root)).not.toBe(worktreesOf(one.home, two.root));
    expect(worktreeFolder(one.home, one.root, 'APP-1')).toBe(
      join(worktreesOf(one.home, one.root), 'APP-1'),
    );
  });

  it.skipIf(process.platform === 'win32')('are the same for a link to the repository', () => {
    const { dir, root, home } = repo();
    const link = join(dir, 'link');
    symlinkSync(root, link);
    expect(worktreesOf(home, link)).toBe(worktreesOf(home, root));
  });
});

describe('opening a worktree', () => {
  it('makes one on a new branch from the base, leaving the checkout as it was', async () => {
    const { root, home } = repo();
    const opened = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: config(),
      agents: [],
      env: ENV,
    });

    expect(opened).toMatchObject({ branch: BRANCH, created: true, setup: [], ready: true });
    expect(opened.path).toBe(worktreeFolder(home, root, 'APP-1'));
    expect(readFileSync(join(opened.path, 'README.md'), 'utf8')).toBe('# app\n');
    expect(git(opened.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    expect(git(opened.path, 'rev-parse', 'HEAD')).toBe(git(root, 'rev-parse', 'main'));
    // It tracks nothing, so nothing is pushed by accident.
    expect(() => git(opened.path, 'rev-parse', '--abbrev-ref', '@{upstream}')).toThrow();
    expect(git(root, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(git(root, 'status', '--porcelain')).toBe('');
  });

  it('opens the same one again without making it twice', async () => {
    const { root, home } = repo();
    const first = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: config(),
      agents: [],
      env: ENV,
    });
    const again = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: config(),
      agents: [],
      env: ENV,
    });
    expect(again).toEqual({ ...first, created: false });
    expect(listWorktrees(root)).toHaveLength(2);
  });

  it('carries on from the branch a closed one left, under the title it had then', async () => {
    const { root, home } = repo();
    const first = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: config(),
      agents: [],
      env: ENV,
    });
    writeFileSync(join(first.path, 'tokens.ts'), 'export const tokens = 1;\n');
    git(first.path, 'add', '.');
    git(first.path, 'commit', '-q', '-m', 'store the tokens');
    const commit = git(first.path, 'rev-parse', 'HEAD');
    closeWorktree({ root, path: first.path, branch: first.branch, deleteBranch: false });
    expect(existsSync(first.path)).toBe(false);
    expect(commitsAhead(root, 'main', BRANCH)).toEqual([commit]);

    const renamed = { ...TICKET, title: 'Keep sign-in tokens safe', branch: BRANCH };
    const second = await openWorktree({
      root,
      home,
      ticket: renamed,
      config: config(),
      agents: [],
      env: ENV,
    });
    expect(second).toMatchObject({ branch: BRANCH, created: true, ready: true });
    expect(git(second.path, 'rev-parse', 'HEAD')).toBe(commit);
  });

  it('starts from the base as fetched when there is no local branch of that name', async () => {
    const source = repo('upstream');
    git(source.root, 'branch', 'release');
    const { dir, home } = source;
    const root = join(dir, 'clone');
    git(dir, 'clone', '-q', source.root, root);
    expect(branchExists(root, 'release')).toBe(false);

    const opened = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: config([], 'release'),
      agents: [],
      env: ENV,
    });
    expect(git(opened.path, 'rev-parse', 'HEAD')).toBe(git(root, 'rev-parse', 'origin/release'));
  });

  it('refuses when the base branch is not there', async () => {
    const { root, home } = repo();
    const error = await refusal(
      openWorktree({
        root,
        home,
        ticket: TICKET,
        config: config([], 'trunk'),
        agents: [],
        env: ENV,
      }),
    );
    expect(error.code).toBe('NOT_FOUND');
    expect(error.hint).toContain('conductor.base_branch');
    expect(branchExists(root, BRANCH)).toBe(false);
  });

  it('refuses a worktree of the ticket’s that is on some other branch', async () => {
    const { root, home } = repo();
    const opened = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: config(),
      agents: [],
      env: ENV,
    });
    git(opened.path, 'switch', '-q', '-c', 'experiment');
    const error = await refusal(
      openWorktree({ root, home, ticket: TICKET, config: config(), agents: [], env: ENV }),
    );
    expect(error.code).toBe('GIT_ERROR');
    expect(error.message).toContain('is not on one of its branches');
  });

  it('refuses a folder in the way that is not one of its worktrees', async () => {
    const { root, home } = repo();
    const path = worktreeFolder(home, root, 'APP-1');
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'notes.txt'), 'mine\n');
    const error = await refusal(
      openWorktree({ root, home, ticket: TICKET, config: config(), agents: [], env: ENV }),
    );
    expect(error.code).toBe('ALREADY_EXISTS');
    expect(readFileSync(join(path, 'notes.txt'), 'utf8')).toBe('mine\n');
  });

  it('makes it again when its folder was deleted by hand', async () => {
    const { root, home } = repo();
    const first = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: config(),
      agents: [],
      env: ENV,
    });
    rmSync(first.path, { recursive: true, force: true });
    expect(listWorktrees(root)).toHaveLength(2);
    const second = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: config(),
      agents: [],
      env: ENV,
    });
    expect(second).toMatchObject({ created: true, ready: true, branch: BRANCH });
    expect(existsSync(join(second.path, 'README.md'))).toBe(true);
  });

  it('refuses when git keeps a locked worktree whose folder is gone', async () => {
    const { root, home } = repo();
    const first = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: config(),
      agents: [],
      env: ENV,
    });
    git(root, 'worktree', 'lock', first.path);
    rmSync(first.path, { recursive: true, force: true });
    const error = await refusal(
      openWorktree({ root, home, ticket: TICKET, config: config(), agents: [], env: ENV }),
    );
    expect(error.code).toBe('GIT_ERROR');
    expect(error.hint).toContain('git worktree unlock');
  });
});

describe('setup commands', () => {
  const SETUP = [node("require('fs').writeFileSync('setup.txt', 'ready')")];

  it('do not run, and nothing is made, until a person trusts them', async () => {
    const { root, home } = repo();
    const error = await refusal(
      openWorktree({ root, home, ticket: TICKET, config: config(SETUP), agents: [], env: ENV }),
    );
    expect(error.code).toBe('NOT_TRUSTED');
    expect(error.hint).toContain('clara trust');
    expect(existsSync(worktreeFolder(home, root, 'APP-1'))).toBe(false);
    expect(branchExists(root, BRANCH)).toBe(false);
  });

  it('run once in the new worktree once trusted, and not when it is opened again', async () => {
    const { root, home } = repo();
    const board = config(SETUP);
    trustStore(home).grant(root, commandsToTrust(board, []), new Date());
    const seen: string[] = [];
    const opened = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: board,
      agents: [],
      env: ENV,
      onSetup: (result) => seen.push(result.name),
    });
    expect(opened.ready).toBe(true);
    expect(opened.setup.map((result) => [result.name, result.passed])).toEqual([['setup-1', true]]);
    expect(seen).toEqual(['setup-1']);
    expect(readFileSync(join(opened.path, 'setup.txt'), 'utf8')).toBe('ready');
    expect(existsSync(join(root, 'setup.txt'))).toBe(false);

    const again = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: board,
      agents: [],
      env: ENV,
    });
    expect(again).toMatchObject({ created: false, setup: [], ready: true });
  });

  it('that changed after they were trusted are refused again', async () => {
    const { root, home } = repo();
    trustStore(home).grant(root, commandsToTrust(config(SETUP), []), new Date());
    const changed = config([...SETUP, node('process.exit(0)')]);
    const error = await refusal(
      openWorktree({ root, home, ticket: TICKET, config: changed, agents: [], env: ENV }),
    );
    expect(error.code).toBe('NOT_TRUSTED');
  });

  it('stop at the first that fails, and take the new worktree and branch away again', async () => {
    const { root, home } = repo();
    const board = config([
      node("console.error('no network'); process.exit(3)"),
      node("require('fs').writeFileSync('never.txt', '')"),
    ]);
    trustStore(home).grant(root, commandsToTrust(board, []), new Date());
    const opened = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: board,
      agents: [],
      env: ENV,
    });
    expect(opened.ready).toBe(false);
    expect(opened.setup).toHaveLength(1);
    expect(opened.setup[0]).toMatchObject({ name: 'setup-1', passed: false, exit_code: 3 });
    expect(opened.setup[0]?.tail).toContain('no network');
    expect(existsSync(opened.path)).toBe(false);
    expect(branchExists(root, BRANCH)).toBe(false);
    expect(listWorktrees(root)).toHaveLength(1);
  });

  it('that fail on a branch the ticket already had leave the branch and its work', async () => {
    const { root, home } = repo();
    git(root, 'branch', BRANCH);
    const board = config([node('process.exit(1)')]);
    trustStore(home).grant(root, commandsToTrust(board, []), new Date());
    const opened = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: board,
      agents: [],
      env: ENV,
    });
    expect(opened.ready).toBe(false);
    expect(existsSync(opened.path)).toBe(false);
    expect(branchExists(root, BRANCH)).toBe(true);
  });
});

describe('closing a worktree', () => {
  it('removes it with what was not committed, and the branch when asked', async () => {
    const { root, home } = repo();
    const opened = await openWorktree({
      root,
      home,
      ticket: TICKET,
      config: config(),
      agents: [],
      env: ENV,
    });
    writeFileSync(join(opened.path, 'scratch.txt'), 'half done\n');
    closeWorktree({ root, path: opened.path, branch: opened.branch, deleteBranch: true });
    expect(existsSync(opened.path)).toBe(false);
    expect(branchExists(root, BRANCH)).toBe(false);
    expect(listWorktrees(root).map((tree) => tree.main)).toEqual([true]);
    // What is gone is already gone.
    closeWorktree({ root, path: opened.path, branch: opened.branch, deleteBranch: true });
  });
});

describe('a worktree’s git files, which an agent working in it could change', () => {
  async function opened() {
    const made = repo();
    const tree = await openWorktree({
      root: made.root,
      home: made.home,
      ticket: TICKET,
      config: config(),
      agents: [],
      env: ENV,
    });
    const own = git(tree.path, 'rev-parse', '--absolute-git-dir');
    return { ...made, path: tree.path, own };
  }

  it('are as git made them after it is opened', async () => {
    const { root, path } = await opened();
    expect(worktreeChanged(root, path)).toBeUndefined();
  });

  it('are refused when .git names a git folder of the agent’s, and no git runs there', async () => {
    const { root, home, path, dir } = await opened();
    // A git folder of its own, whose config names a program that `git status` would run.
    const fake = join(path, '.cache', 'g');
    const marker = join(dir, 'ran.txt');
    mkdirSync(join(fake, 'objects'), { recursive: true });
    mkdirSync(join(fake, 'refs'), { recursive: true });
    writeFileSync(join(fake, 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(
      join(fake, 'config'),
      `[core]\n\trepositoryformatversion = 0\n\tfsmonitor = touch ${marker}\n`,
    );
    replaceFile(join(path, '.git'), `gitdir: ${fake}\n`);
    expect(worktreeChanged(root, path)).toMatch(
      /\.git names .*\.cache[\\/]g, which is not one of the repository's worktree folders\.$/,
    );
    const error = await refusal(
      openWorktree({ root, home, ticket: TICKET, config: config(), agents: [], env: ENV }),
    );
    expect(error.code).toBe('GIT_ERROR');
    expect(error.message).toMatch(
      /^The git files of APP-1's worktree at .* are not as git made them/,
    );
    expect(error.hint).toContain('git worktree remove --force');
    expect(existsSync(marker)).toBe(false);
  });

  it('are refused when .git is a folder, or does not name a git folder as git writes it', async () => {
    const { root, path } = await opened();
    replaceFile(join(path, '.git'), 'gitdir:\n');
    expect(worktreeChanged(root, path)).toMatch(/does not name a git folder as git writes it\.$/);
    rmSync(join(path, '.git'));
    mkdirSync(join(path, '.git'));
    expect(worktreeChanged(root, path)).toMatch(/is not the file git made\.$/);
  });

  it('are refused when the worktree’s own git folder names another repository or worktree', async () => {
    const { root, path, own, dir } = await opened();
    const commondir = readFileSync(join(own, 'commondir'), 'utf8');
    writeFileSync(join(own, 'commondir'), `${dir}\n`);
    expect(worktreeChanged(root, path)).toMatch(/names another repository than /);
    writeFileSync(join(own, 'commondir'), commondir);
    writeFileSync(join(own, 'gitdir'), `${join(dir, 'elsewhere', '.git')}\n`);
    expect(worktreeChanged(root, path)).toMatch(/names another worktree than /);
  });

  it('are refused when the worktree’s git folder has a config of its own', async () => {
    const { root, path, own } = await opened();
    writeFileSync(join(own, 'config.worktree'), '[core]\n\tfsmonitor = true\n');
    expect(worktreeChanged(root, path)).toMatch(/has a config of its own/);
  });
});

describe('the git underneath', () => {
  it('says what git said when it cannot list worktrees outside a repository', () => {
    const outside = tempDir();
    let error: ClaraError | undefined;
    try {
      listWorktrees(outside);
    } catch (caught) {
      error = caught as ClaraError;
    }
    expect(error?.code).toBe('GIT_ERROR');
    expect(error?.message).toMatch(/Git could not list the worktrees: .*not a git repository/i);
    expect(error?.hint).toContain('git worktree list');
  });

  it('refuses to delete the branch a checkout is on, in git’s words', () => {
    const { root } = repo();
    let error: ClaraError | undefined;
    try {
      deleteBranch(root, 'main');
    } catch (caught) {
      error = caught as ClaraError;
    }
    expect(error?.code).toBe('GIT_ERROR');
    expect(error?.message).toContain('Git could not delete the branch main');
    expect(branchExists(root, 'main')).toBe(true);
  });

  it('finds worktrees by path, links and all, and counts no commits for a missing branch', () => {
    const { root, home } = repo();
    expect(worktreeAt(root, root)?.main).toBe(true);
    expect(worktreeAt(root, join(home, 'nowhere'))).toBeUndefined();
    expect(samePath(join(root, 'not', 'there'), join(root, 'not', 'there'))).toBe(true);
    expect(samePath(join(root, 'a'), join(root, 'b'))).toBe(false);
    expect(commitsAhead(root, 'main', 'clara/APP-9')).toEqual([]);
  });
});
