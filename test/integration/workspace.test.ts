/**
 * Workspace mode (D13, 2), as M9's proof asks: two repositories sharing one workspace's board.
 * Each keeps its own project in the workspace, `clara workspace` shows both from either, a
 * third clone joins a project that is already there, and `clara sync` commits the board in the
 * workspace's own repository, never in the code's.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { proposeKey } from '../../cli/detect.js';
import type { Home } from '../../cli/workspace.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** A git repository that will hold the workspace in `boards/`, and two code repositories. */
function setup(): { shared: string; boards: string; web: CliSession; api: CliSession } {
  const shared = realpathSync.native(tempDir('clara-shared-'));
  git(shared, 'init', '-q', '-b', 'main');
  git(shared, 'config', 'user.name', 'Ada Lovelace');
  git(shared, 'config', 'user.email', 'ada@example.com');
  git(shared, 'config', 'commit.gpgsign', 'false');
  git(shared, 'commit', '-q', '--allow-empty', '-m', 'start');
  return {
    shared,
    boards: join(shared, 'boards'),
    web: cliSession({ git: true }),
    api: cliSession({ git: true }),
  };
}

async function home(s: CliSession): Promise<Home> {
  return JSON.parse(await s.ok(['workspace', '--json'])) as Home;
}

// Each test runs git and the CLI over two repositories: seconds alone, more under a full run.
describe('a workspace shared by two repositories', { timeout: 60_000 }, () => {
  it('keeps a project for each, shows both from either, and commits in its own repository', async () => {
    const { shared, boards, web, api } = setup();

    const made = await web.ok(['init', '--yes', '--workspace', boards, '--key', 'WEB']);
    expect(made).toContain('in the workspace boards');
    expect(made).toContain('.clara.json');
    expect(JSON.parse(readFileSync(join(web.dir, '.clara.json'), 'utf8'))).toEqual({
      workspace: expect.stringMatching(/boards$/),
      project: 'WEB',
    });
    expect(existsSync(join(web.dir, '.clara'))).toBe(false);
    expect(existsSync(join(boards, 'WEB', 'config.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(boards, 'workspace.json'), 'utf8'))).toEqual({
      v: 1,
      name: 'boards',
    });

    await api.ok(['init', '--yes', '--workspace', boards, '--key', 'API']);
    expect(existsSync(join(boards, 'API', 'config.json'))).toBe(true);

    await web.ok(['add', 'Send sign-in links by email']);
    await web.ok(['add', 'Expire old links']);
    await web.ok(['move', '1', 'in_progress']);
    await api.ok(['add', 'Rate-limit the token endpoint']);
    await api.ok(['claim', '1']);
    await api.ok(['block', '1', 'The limit is not decided', '--question', 'How many a minute?']);

    // Each repository works its own project's board.
    expect(await web.ok(['list'])).toContain('WEB-1');
    expect(await web.ok(['list'])).not.toContain('API-1');
    expect(await api.ok(['list'])).toContain('API-1');
    expect(await api.ok(['list'])).not.toContain('WEB-1');

    // Either repository sees the whole workspace, its own project marked.
    const seen = await home(web);
    expect(seen.workspace).toEqual({ name: 'boards', dir: boards });
    expect(seen.projects.map((project) => [project.key, project.current])).toEqual([
      ['API', false],
      ['WEB', true],
    ]);
    const [apiHome, webHome] = seen.projects;
    expect(webHome?.in_progress).toEqual([
      { id: 'WEB-1', title: 'Send sign-in links by email', assignee: 'ada-lovelace' },
    ]);
    expect(apiHome?.blocked).toEqual([
      expect.objectContaining({ id: 'API-1', question: 'How many a minute?' }),
    ]);
    expect((await home(api)).projects.map((project) => project.current)).toEqual([true, false]);

    const text = await web.ok(['workspace'], { env: { NO_COLOR: '1' } });
    expect(text).toMatch(/API\s/);
    expect(text).toContain('WEB');
    expect(text).toContain('(this repository)');
    expect(text).toContain('WEB-1');
    expect(text).toContain('API-1');

    // Run in the workspace folder itself, it shows every project, none of them current.
    const inside = JSON.parse(await web.ok(['workspace', '--json'], { cwd: boards })) as Home;
    expect(inside.projects.map((project) => project.current)).toEqual([false, false]);

    // Sync commits the board where its files are: the workspace's repository.
    const codeHead = git(web.dir, 'rev-parse', 'HEAD');
    await web.ok(['sync']);
    expect(git(web.dir, 'rev-parse', 'HEAD')).toBe(codeHead);
    const files = git(shared, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n');
    expect(files.length).toBeGreaterThan(0);
    expect(files.every((file) => file.startsWith('boards/WEB/'))).toBe(true);
    // The other project's changes are its own repository's to commit.
    expect(git(shared, 'status', '--porcelain', '--', 'boards/API')).not.toBe('');

    // From a linked worktree of the code, the workspace's repository is still synced: it is
    // no checkout's, unlike a `.clara` board, which is the main checkout's to commit.
    git(web.dir, 'add', '.clara.json');
    git(web.dir, 'commit', '-q', '--no-verify', '-m', 'chore: keep the board in a workspace');
    const wt = join(realpathSync.native(tempDir('clara-wt-')), 'web-wt');
    git(web.dir, 'worktree', 'add', '-q', '--detach', wt);
    await web.ok(['add', 'Rotate the signing key'], { cwd: wt });
    const before = git(shared, 'rev-parse', 'HEAD');
    const synced = await web.ok(['sync'], { cwd: wt, env: { NO_COLOR: '1' } });
    expect(git(shared, 'rev-parse', 'HEAD')).not.toBe(before);
    expect(synced).toContain(`in the workspace's repository, ${shared}`);
    expect(git(shared, 'status', '--porcelain', '--', 'boards/WEB')).toBe('');
  });

  it('lets a second clone join a project the workspace already has', async () => {
    const { boards, web } = setup();
    await web.ok(['init', '--yes', '--workspace', boards, '--key', 'WEB']);
    await web.ok(['add', 'Send sign-in links by email']);

    const clone = cliSession({ git: true });
    const joined = await clone.ok(['init', '--yes', '--workspace', boards, '--key', 'WEB']);
    expect(joined).toContain('Linked this repository to WEB');
    expect(await clone.ok(['list'])).toContain('Send sign-in links by email');
    // Run again, init says the board is there rather than making another.
    const again = await clone.clara(['init', '--yes']);
    expect(again.code).not.toBe(0);
  });

  it('joins a project only under a key someone named, never one proposed from the folder', async () => {
    const { boards, web } = setup();
    const clone = cliSession({ git: true });
    // Another repository already has the key this clone's folder name would propose.
    const taken = proposeKey(basename(clone.dir));
    await web.ok(['init', '--yes', '--workspace', boards, '--key', taken]);

    const refused = await clone.clara(['init', '--yes', '--workspace', boards]);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(`already has a project ${taken}`);
    expect(refused.err).toContain(`--key ${taken}`);
    expect(existsSync(join(clone.dir, '.clara.json'))).toBe(false);

    await clone.ok(['init', '--yes', '--workspace', boards, '--key', 'OWN']);
    expect(existsSync(join(boards, 'OWN', 'config.json'))).toBe(true);
  });

  it('refuses a workspace beside a board already in the repository, and a folder of other files', async () => {
    const { boards, web } = setup();
    await web.ok(['init', '--yes', '--key', 'WEB']);
    const both = await web.clara(['init', '--yes', '--workspace', boards, '--key', 'WEB']);
    expect(both.code).not.toBe(0);
    expect(both.err).toContain('There is a board here already');
    expect(existsSync(boards)).toBe(false);

    const busy = join(tempDir('clara-busy-'), 'notes');
    mkdirSync(busy);
    writeFileSync(join(busy, 'todo.md'), 'mine\n');
    const api = cliSession({ git: true });
    const refused = await api.clara(['init', '--yes', '--workspace', busy, '--key', 'API']);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('already holds other files');
    expect(existsSync(join(api.dir, '.clara.json'))).toBe(false);
  });

  it('names a broken link to any command that needs the board', async () => {
    const s = cliSession({ git: true });
    writeFileSync(
      join(s.dir, '.clara.json'),
      JSON.stringify({ workspace: '../no-such-workspace', project: 'WEB' }),
    );
    const listed = await s.clara(['list']);
    expect(listed.code).not.toBe(0);
    expect(listed.err).toContain('is not a Clara workspace');
    const escaped = cliSession({ git: true });
    writeFileSync(
      join(escaped.dir, '.clara.json'),
      JSON.stringify({ workspace: '..', project: '../etc' }),
    );
    const refused = await escaped.clara(['list']);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('is not a link Clara can follow');
  });
});
