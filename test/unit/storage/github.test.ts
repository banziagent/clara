import { describe, expect, it } from 'vitest';
import { fixedEnv } from '../../../library/env.js';
import { isClaraError } from '../../../library/errors.js';
import { serializeConfig } from '../../../library/format/config.js';
import { execute, type Session } from '../../../library/ops/engine.js';
import { ticketCreate } from '../../../library/ops/tickets.js';
import {
  type GitHubStorage,
  gitHubCache,
  gitHubStorage,
  isBranchName,
  isRepoName,
} from '../../../library/storage/github.js';
import { memoryLocalStore, memoryStorage } from '../../../library/storage/memory.js';
import { storageConformance } from '../../conformance/storage.js';
import { makeConfig } from '../../helpers/factory.js';
import { fakeGitHub } from '../../helpers/fake-github.js';

/** A ticket file as Clara writes it, made on a board in memory. */
async function created(title: string): Promise<string> {
  const storage = memoryStorage({ 'config.json': serializeConfig(makeConfig()) });
  const session: Session = { storage, env: fixedEnv(), checkOutput: true };
  await execute(ticketCreate, session, 'bharat', { title });
  return (await storage.read('tickets/GEN-1.md'))?.content ?? '';
}

let made = 0;

/** A fresh repository on the fake GitHub, and a person who may write it. */
function setup(files: Record<string, string> = {}) {
  const github = fakeGitHub();
  made += 1;
  const repo = `acme/board-${made}`;
  github.repo(repo, files);
  const token = github.user({ login: 'sam', id: 7, read: [], write: [repo] });
  const open = (extra: Partial<Parameters<typeof gitHubStorage>[0]> = {}) =>
    gitHubStorage({ repo, branch: 'main', token, fetch: github.fetch, poll: 20, ...extra });
  return { github, repo, token, open };
}

const handles = new WeakMap<GitHubStorage, () => GitHubStorage>();

storageConformance('github', {
  async create() {
    const { open } = setup();
    const storage = open();
    handles.set(storage, () => open());
    return storage;
  },
  async reopen(storage) {
    return (handles.get(storage as GitHubStorage) as () => GitHubStorage)();
  },
});

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (isClaraError(error)) return `${error.code}: ${error.message} ${error.hint}`;
    throw error;
  }
  return 'no error';
}

describe('the GitHub storage adapter', () => {
  it('keeps the board in its folder of the repository, one commit per change', async () => {
    const { github, repo, open } = setup({ 'src/app.ts': 'export {};\n' });
    const storage = open();
    await storage.commit(
      [
        { type: 'write', path: 'config.json', content: '{}\n' },
        { type: 'append', path: 'activity/2026-11.jsonl', content: '{"a":1}\n' },
      ],
      'clara: init (sam)',
    );
    expect(github.files(repo)).toEqual({
      'README.md': `# ${repo}\n`,
      'src/app.ts': 'export {};\n',
      '.clara/config.json': '{}\n',
      '.clara/activity/2026-11.jsonl': '{"a":1}\n',
    });
    expect(github.log(repo).map((commit) => [commit.message, commit.author])).toEqual([
      ['clara: init (sam)', 'sam'],
      ['first commit', 'someone'],
    ]);
    // Nothing outside the board is seen through it.
    expect((await storage.list('')).map((entry) => entry.path)).toEqual([
      'activity/2026-11.jsonl',
      'config.json',
    ]);
  });

  it('reads a board kept in another folder, on another branch', async () => {
    const github = fakeGitHub();
    github.repo('acme/mono', { 'boards/web/config.json': '{"key":"WEB"}\n' }, { branch: 'trunk' });
    const token = github.user({ login: 'sam', id: 7, read: ['acme/mono'], write: [] });
    const storage = gitHubStorage({
      repo: 'acme/mono',
      branch: 'trunk',
      path: 'boards/web',
      token,
      fetch: github.fetch,
    });
    expect((await storage.read('config.json'))?.content).toBe('{"key":"WEB"}\n');
    expect(storage.folder).toBe('boards/web');
  });

  it('asks for an unchanged branch with its ETag, which costs no quota, and keeps objects by hash', async () => {
    const { github, open } = setup({
      '.clara/config.json': '{}\n',
      '.clara/tickets/A-1.md': 'one\n',
    });
    const storage = open();
    await storage.read('config.json');
    await storage.read('tickets/A-1.md');
    const first = github.counted();
    for (let round = 0; round < 5; round += 1) {
      await storage.version();
      await storage.list('');
      await storage.read('config.json');
      await storage.read('tickets/A-1.md');
    }
    // Every one of those asked GitHub whether the branch moved, and was told no for free.
    expect(github.counted()).toBe(first);
    expect(
      github.requests.filter((request) => request.status === 304).length,
    ).toBeGreaterThanOrEqual(20);
  });

  it('asks once for calls made at the same moment', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [`.clara/tickets/A-${i + 1}.md`, `${i}\n`]),
    );
    const { github, open } = setup(files);
    const storage = open();
    await Promise.all(Array.from({ length: 30 }, (_, i) => storage.read(`tickets/A-${i + 1}.md`)));
    expect(github.requests.filter((request) => request.path.includes('/git/ref/')).length).toBe(1);
  });

  it('shares what it learned between handles through a cache', async () => {
    const { github, open } = setup({ '.clara/config.json': '{}\n' });
    const cache = gitHubCache();
    await open({ cache }).read('config.json');
    const before = github.counted();
    await open({ cache }).read('config.json');
    expect(github.counted()).toBe(before);
  });

  it('sees what was pushed to the branch from elsewhere', async () => {
    const { github, repo, open } = setup({ '.clara/config.json': '{}\n' });
    const storage = open();
    const before = await storage.version();
    github.push(repo, { '.clara/tickets/A-1.md': 'pushed\n' });
    expect(await storage.version()).not.toBe(before);
    expect((await storage.read('tickets/A-1.md'))?.content).toBe('pushed\n');
  });

  it('puts its commit on top of one pushed while it worked, when no version was expected', async () => {
    const { github, repo, open } = setup({ '.clara/config.json': '{}\n' });
    const storage = open();
    await storage.version();
    let pushed = false;
    const racing = gitHubStorage({
      repo,
      branch: 'main',
      token: github.user({ login: 'kim', id: 8, read: [], write: [repo] }),
      fetch: async (input, init) => {
        // A push lands between Clara's commit and its move of the branch, once.
        if (!pushed && init?.method === 'PATCH') {
          pushed = true;
          github.push(repo, { '.clara/tickets/A-9.md': 'theirs\n' });
        }
        return github.fetch(input, init);
      },
    });
    await racing.commit(
      [{ type: 'append', path: 'activity/log.jsonl', content: 'mine\n' }],
      'clara: mine (kim)',
    );
    expect(github.files(repo)['.clara/tickets/A-9.md']).toBe('theirs\n');
    expect(github.files(repo)['.clara/activity/log.jsonl']).toBe('mine\n');
    expect(github.log(repo)[0]?.message).toBe('clara: mine (kim)');
  });

  it('runs an operation through the rules, re-run on a lost race, as one commit by its author', async () => {
    const { github, repo } = setup({ '.clara/config.json': serializeConfig(makeConfig()) });
    let raced = false;
    const storage = gitHubStorage({
      repo,
      branch: 'main',
      token: github.user({ login: 'sherwin', id: 1, read: [], write: [repo] }),
      fetch: async (input, init) => {
        // Someone else's ticket lands just before Clara moves the branch, once.
        if (!raced && init?.method === 'PATCH') {
          raced = true;
          github.push(repo, { '.clara/tickets/GEN-1.md': await created('Theirs') });
        }
        return github.fetch(input, init);
      },
    });
    const session: Session = {
      storage,
      env: fixedEnv(),
      local: memoryLocalStore(),
      checkOutput: true,
      sleep: async () => undefined,
    };
    const result = await execute(ticketCreate, session, 'sherwin', { title: 'Sign in' });
    // The rules ran again on top of the other ticket, so the new one took the next number.
    expect(result.value.ticket.id).toBe('GEN-2');
    expect(github.log(repo)[0]?.message).toBe('clara: GEN-2 created (sherwin)');
    expect(github.log(repo)[0]?.author).toBe('sherwin');
    expect(github.files(repo)['.clara/tickets/GEN-2.md']).toContain('title: Sign in');
    expect(github.files(repo)['.clara/tickets/GEN-1.md']).toContain('title: Theirs');
  });

  it('skips links and submodules in the board folder, and never shows private folders', async () => {
    const { open } = setup({ '.clara/config.json': '{}\n', '.clara/.local/undo.json': 'x' });
    const storage = open();
    expect((await storage.list('')).map((entry) => entry.path)).toEqual(['config.json']);
  });

  it('says plainly when the branch, the repository or the token is wrong', async () => {
    const { github, repo, token, open } = setup();
    expect(await codeOf(() => open({ branch: 'nope' }).version())).toMatch(
      /^NO_BOARD: .* has no branch nope/,
    );
    expect(await codeOf(() => open({ repo: 'acme/missing' }).version())).toMatch(/^NO_ACCESS: /);
    expect(await codeOf(() => open({ token: 'ghu_wrong' }).version())).toMatch(/^NOT_SIGNED_IN: /);
    const reader = github.user({ login: 'ro', id: 9, read: [repo], write: [] });
    const readOnly = open({ token: reader });
    expect(await readOnly.list('')).toEqual([]);
    expect(
      await codeOf(() => readOnly.commit([{ type: 'write', path: 'a.md', content: 'a' }], 'a')),
    ).toMatch(/^NO_ACCESS: GitHub did not let this token write a file/);
    // The token is never in what Clara says.
    for (const attempt of [
      () => open({ repo: 'acme/missing' }).version(),
      () => open({ token: 'ghu_wrong' }).version(),
    ]) {
      expect(await codeOf(attempt)).not.toContain(token);
    }
  });

  it('explains a rate limit with when it ends, and sends the token in a header only', async () => {
    const { github, token, open } = setup();
    const storage = open();
    await storage.version();
    github.limit(Date.UTC(2026, 10, 24, 15, 42) / 1000);
    const said = await codeOf(() => open().version());
    expect(said).toMatch(/^RATE_LIMITED: GitHub is limiting how often this token can ask/);
    expect(said).toContain('at 15:42 UTC');
    github.restore();
    expect(github.requests.every((request) => !request.path.includes(token))).toBe(true);
    expect(github.requests.filter((request) => request.auth === `Bearer ${token}`).length).toBe(
      github.requests.length,
    );
  });

  it('reads a public repository with no token, and writes nothing without one', async () => {
    const github = fakeGitHub();
    github.repo('acme/open', { '.clara/config.json': '{}\n' }, { private: false });
    const storage = gitHubStorage({ repo: 'acme/open', branch: 'main', fetch: github.fetch });
    expect((await storage.read('config.json'))?.content).toBe('{}\n');
    expect(github.requests.every((request) => request.auth === null)).toBe(true);
    expect(
      await codeOf(() => storage.commit([{ type: 'write', path: 'a.md', content: 'a' }], 'a')),
    ).toMatch(/^NOT_SIGNED_IN: /);
  });

  it('says a protected branch is protected, after one try, instead of racing it five times', async () => {
    const { github, repo, open } = setup({ '.clara/config.json': '{}\n' });
    github.protect(repo);
    const storage = open();
    const said = await codeOf(() =>
      storage.commit([{ type: 'write', path: 'a.md', content: 'a\n' }], 'clara: a (sam)'),
    );
    expect(said).toMatch(
      /^NO_ACCESS: GitHub would not move main in acme\/board-\d+: the branch is protected/,
    );
    expect(said).toContain('CLARA_BRANCH');
    expect(github.requests.filter((request) => request.method === 'PATCH')).toHaveLength(1);
    expect(github.log(repo)).toHaveLength(1);
  });

  it('trusts a recent look at the branch for as long as it is told, then asks again', async () => {
    const github = fakeGitHub();
    github.repo('acme/open', { '.clara/config.json': '{}\n' }, { private: false });
    let at = 0;
    const storage = gitHubStorage({
      repo: 'acme/open',
      branch: 'main',
      fetch: github.fetch,
      fresh: 60_000,
      now: () => at,
    });
    const first = await storage.version();
    const refs = () =>
      github.requests.filter((request) => request.path.includes('/git/ref/')).length;
    expect(refs()).toBe(1);
    const pushed = github.push('acme/open', { '.clara/config.json': '{"a":1}\n' });
    at = 59_999;
    expect(await storage.version()).toBe(first);
    expect(refs()).toBe(1);
    at = 60_000;
    expect(await storage.version()).toBe(pushed);
    expect(refs()).toBe(2);
    // Without a token every call counts against the host's allowance, a 304 too.
    at = 200_000;
    await storage.version();
    expect(github.requests.at(-1)?.status).toBe(304);
    expect(github.counted()).toBe(github.requests.length);
  });

  it('refuses a repository, branch or folder that is not one', () => {
    for (const repo of ['acme', 'acme/x/y', '../x', 'acme/x.git', 'a b/c', 'acme/.hidden']) {
      expect(isRepoName(repo), repo).toBe(false);
    }
    for (const branch of [
      '',
      '/main',
      'main/',
      'a..b',
      'a//b',
      'x.lock',
      'a@{1}',
      'a b',
      'feat/.x',
    ]) {
      expect(isBranchName(branch), branch).toBe(false);
    }
    expect(isRepoName('acme/board.web')).toBe(true);
    expect(isBranchName('release/2026.11')).toBe(true);
    const fetch = fakeGitHub().fetch;
    expect(() => gitHubStorage({ repo: 'acme', branch: 'main', fetch })).toThrow(
      /not a repository/,
    );
    expect(() => gitHubStorage({ repo: 'a/b', branch: 'a..b', fetch })).toThrow(/not a branch/);
    expect(() => gitHubStorage({ repo: 'a/b', branch: 'main', path: '../up', fetch })).toThrow(
      /not a folder/,
    );
    expect(() => gitHubStorage({ repo: 'a/b', branch: 'main', path: '.git', fetch })).toThrow(
      /not a folder/,
    );
  });
});
