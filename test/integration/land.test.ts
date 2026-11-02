/**
 * Landing approved work (D9, D-105), against real git, a bare repository standing in for the
 * remote, and the fake `gh`: a pull request with a body made from the ticket, a merge into a
 * clean checkout of the base branch, or nothing, as `conductor.on_approve` says. Everything
 * that would stop it is found before anything changes.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type LandOptions, land, planLanding } from '../../library/conductor/land.js';
import { worktreeFolder } from '../../library/conductor/worktree.js';
import { systemEnv } from '../../library/env.js';
import { type ClaraError, isClaraError } from '../../library/errors.js';
import { loadLog } from '../../library/log/log.js';
import type { Ticket } from '../../library/model/types.js';
import { execute, type Session } from '../../library/ops/engine.js';
import { loadBoard } from '../../library/ops/load.js';
import { ticketCreate } from '../../library/ops/tickets.js';
import { ticketApprove, ticketClaim, ticketComplete } from '../../library/ops/workflow.js';
import { diskLocalStore, diskStorage } from '../../library/storage/fs.js';
import { fakeGh } from '../helpers/agents.js';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const BY = 'ada-lovelace';
const AGENT = 'agent:claude';
const RUN_BRANCH = 'clara/APP-1-sign-in-with-a-link';

interface RepoOptions {
  onApprove?: 'pr' | 'merge' | 'none';
  /** Give the repository a remote named origin: a bare repository next to it. */
  remote?: boolean;
  branch?: string;
}

async function repo(options: RepoOptions = {}) {
  const s = cliSession({ git: true });
  writeFileSync(join(s.dir, 'README.md'), '# app\n');
  s.git('add', 'README.md');
  s.git('commit', '-q', '-m', 'readme');
  await s.ok(['init', '--yes', '--key', 'APP']);
  if (options.onApprove !== undefined) {
    await s.ok(['config', 'conductor.on_approve', options.onApprove]);
  }
  const home = tempDir('clara-land-');
  const remote = join(home, 'remote.git');
  if (options.remote !== false) {
    s.git('init', '-q', '--bare', remote);
    s.git('remote', 'add', 'origin', remote);
  }
  const dir = join(s.dir, '.clara');
  const session: Session = {
    storage: diskStorage(dir),
    local: diskLocalStore(dir),
    env: systemEnv(),
  };
  const branch = options.branch ?? RUN_BRANCH;

  // The work, on its own branch, as a run leaves it.
  s.git('switch', '-q', '-c', branch);
  mkdirSync(join(s.dir, 'src'), { recursive: true });
  writeFileSync(join(s.dir, 'src', 'link.ts'), 'export const TTL_MINUTES = 15;\n');
  s.git('add', 'src');
  s.git('commit', '-q', '-m', 'sign in with a link');
  const commit = s.git('rev-parse', 'HEAD').trim();
  s.git('switch', '-q', 'main');

  await execute(ticketCreate, session, BY, {
    title: 'Sign in with a link',
    description: 'Send a link that signs the person in. Ask @octocat, who fixes #12 elsewhere.',
    criteria: ['Links expire after 15 minutes', 'A used link cannot be used again'],
  });
  await execute(ticketClaim, session, AGENT, { id: 'APP-1' });
  await execute(ticketComplete, session, AGENT, {
    id: 'APP-1',
    summary: 'Links expire after 15 minutes. Closes #3.',
    commit,
    branch,
  });

  const log = join(home, 'gh.jsonl');
  const optionsFor = (env: Record<string, string> = {}): LandOptions => ({
    root: s.dir,
    home,
    session,
    env: { ...process.env, FAKE_GH_LOG: log, ...env },
    by: BY,
    ticket: 'APP-1',
    gh: fakeGh(),
  });
  return {
    s,
    root: s.dir,
    home,
    remote,
    session,
    branch,
    commit,
    optionsFor,
    async approve() {
      await execute(ticketApprove, session, BY, { id: 'APP-1' });
    },
    async ticket(): Promise<Ticket> {
      return (await loadBoard(session.storage)).tickets.get('APP-1') as Ticket;
    },
    calls(): { args: string[]; body: string | null; env: Record<string, string | null> }[] {
      if (!existsSync(log)) return [];
      return readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
    },
  };
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

async function refusal(action: Promise<unknown>): Promise<ClaraError> {
  try {
    await action;
  } catch (error) {
    if (isClaraError(error)) return error;
    throw error;
  }
  throw new Error('expected it to be refused');
}

describe('on_approve pr', () => {
  it('pushes the branch and opens a pull request with a body made from the ticket', async () => {
    const r = await repo();
    const plan = await planLanding(r.optionsFor());
    expect(plan).toEqual({ how: 'pr', id: 'APP-1', branch: RUN_BRANCH, base: 'main', commits: 1 });
    // Planning changes nothing.
    expect(git(r.remote, 'branch', '--list')).toBe('');

    await r.approve();
    const landed = await land(r.optionsFor(), plan);
    expect(landed).toEqual({
      how: 'pr',
      branch: RUN_BRANCH,
      url: 'https://github.com/acme/app/pull/7',
      existed: false,
    });
    expect(git(r.remote, 'rev-parse', `refs/heads/${RUN_BRANCH}`)).toBe(r.commit);
    expect((await r.ticket()).pr).toBe('https://github.com/acme/app/pull/7');
    // The branch stays: the pull request is made of it.
    expect(git(r.root, 'branch', '--list', RUN_BRANCH)).toContain(RUN_BRANCH);

    const [version, create] = r.calls();
    expect(version?.args).toEqual(['--version']);
    expect(create?.args).toEqual([
      'pr',
      'create',
      '--base',
      'main',
      '--head',
      RUN_BRANCH,
      '--title',
      'APP-1: Sign in with a link',
      '--body-file',
      '-',
    ]);
    // gh asks nothing when Clara runs it.
    expect(create?.env.GH_PROMPT_DISABLED).toBe('1');
    const body = create?.body ?? '';
    expect(body).toContain('Links expire after 15 minutes. Closes​ #3.');
    expect(body).toContain('**Ticket:** APP-1 · Sign in with a link');
    expect(body).toContain('- [ ] Links expire after 15 minutes');
    expect(body).toContain('Ask @​octocat, who fixes​ #12 elsewhere.');
    expect(body).toContain(`Handed in by ${AGENT}; approved by ${BY}, and opened by Clara.`);
    expect(body).not.toMatch(/@octocat|Closes #3|fixes #12/);

    // Approving again finds the pull request already there.
    expect(await planLanding(r.optionsFor())).toEqual({
      how: 'none',
      why: 'It has a pull request already: https://github.com/acme/app/pull/7',
      expected: true,
    });
  });

  it('takes the pull request gh says is already open for the branch', async () => {
    const r = await repo();
    const plan = await planLanding(r.optionsFor());
    await r.approve();
    const landed = await land(r.optionsFor({ FAKE_GH_MODE: 'exists' }), plan);
    expect(landed).toMatchObject({ url: 'https://github.com/acme/app/pull/3', existed: true });
    expect((await r.ticket()).pr).toBe('https://github.com/acme/app/pull/3');
  });

  it('fails with what gh said when it cannot open one, and approving again lands it', async () => {
    const r = await repo();
    const plan = await planLanding(r.optionsFor());
    await r.approve();
    const error = await refusal(land(r.optionsFor({ FAKE_GH_MODE: 'fail' }), plan));
    expect(error.code).toBe('LAND_FAILED');
    expect(error.message).toContain('HTTP 403: Resource not accessible');
    expect(error.hint).toContain('clara approve APP-1');
    expect((await r.ticket()).pr).toBeUndefined();

    // The branch is pushed already; the next try pushes nothing new and opens the request.
    const again = await planLanding(r.optionsFor());
    expect(await land(r.optionsFor(), again)).toMatchObject({ how: 'pr', existed: false });
  });

  it('refuses before anything changes without a remote or a gh that starts', async () => {
    const lonely = await repo({ remote: false });
    const noRemote = await refusal(planLanding(lonely.optionsFor()));
    expect(noRemote.code).toBe('LAND_BLOCKED');
    expect(noRemote.message).toContain('no remote named origin');
    expect(noRemote.hint).toContain('conductor.on_approve merge');

    const r = await repo();
    const broken = await refusal(planLanding(r.optionsFor({ FAKE_GH_MODE: 'broken' })));
    expect(broken.code).toBe('LAND_BLOCKED');
    expect(broken.hint).toContain('https://cli.github.com');
    expect(broken.message).toContain('gh command does not start (it exited with 1)');
    const missing = await refusal(
      planLanding({ ...r.optionsFor(), gh: { command: join(r.home, 'no-such-gh'), args: [] } }),
    );
    expect(missing.code).toBe('LAND_BLOCKED');
    expect(missing.message).toContain('gh command is not installed here');
    expect(git(r.remote, 'branch', '--list')).toBe('');
  });
});

describe('on_approve merge', () => {
  it('merges into the clean base checkout, then removes the run worktree and branch', async () => {
    const r = await repo({ onApprove: 'merge' });
    // The run's worktree, where Clara makes it.
    const tree = worktreeFolder(r.home, r.root, 'APP-1');
    mkdirSync(dirname(tree), { recursive: true });
    git(r.root, 'worktree', 'add', '-q', tree, RUN_BRANCH);

    const plan = await planLanding(r.optionsFor());
    expect(plan).toMatchObject({ how: 'merge', branch: RUN_BRANCH, base: 'main', commits: 1 });
    await r.approve();
    const landed = await land(r.optionsFor(), plan);
    expect(landed).toMatchObject({ how: 'merge', branch: RUN_BRANCH, base: 'main', deleted: true });
    if (landed.how !== 'merge') throw new Error('expected a merge');
    expect(landed.commit).toBe(git(r.root, 'rev-parse', 'HEAD'));
    expect(git(r.root, 'log', '-1', '--format=%s')).toBe('Merge APP-1: Sign in with a link');
    expect(readFileSync(join(r.root, 'src', 'link.ts'), 'utf8')).toContain('TTL_MINUTES');
    expect(existsSync(tree)).toBe(false);
    expect(git(r.root, 'branch', '--list', RUN_BRANCH)).toBe('');
    // Nothing reached the remote, and gh was never asked.
    expect(git(r.remote, 'branch', '--list')).toBe('');
    expect(r.calls()).toEqual([]);

    const { events } = await loadLog(r.session.storage);
    const comment = events.filter((event) => event.kind === 'commented').at(-1);
    expect(comment?.actor).toBe(BY);
    expect(comment?.data?.text).toBe(
      `Merged ${RUN_BRANCH} into main as ${landed.commit.slice(0, 12)}.`,
    );
    // Merged, the branch has nothing more to land.
    expect(await planLanding(r.optionsFor())).toMatchObject({ how: 'none' });
  });

  it("keeps a branch a person named, which is theirs, not Clara's", async () => {
    const r = await repo({ onApprove: 'merge', branch: 'feature/sign-in' });
    const landed = await land(r.optionsFor(), await planLanding(r.optionsFor()));
    expect(landed).toMatchObject({ how: 'merge', deleted: false });
    expect(git(r.root, 'branch', '--list', 'feature/sign-in')).toContain('feature/sign-in');
  });

  it('refuses a checkout on another branch, with changes, or a branch that conflicts', async () => {
    const r = await repo({ onApprove: 'merge' });
    r.s.git('switch', '-q', '-c', 'spike');
    const elsewhere = await refusal(planLanding(r.optionsFor()));
    expect(elsewhere.code).toBe('LAND_BLOCKED');
    expect(elsewhere.hint).toContain('git switch main');
    r.s.git('switch', '-q', 'main');

    writeFileSync(join(r.root, 'README.md'), '# app, half edited\n');
    const dirty = await refusal(planLanding(r.optionsFor()));
    expect(dirty.code).toBe('LAND_BLOCKED');
    expect(dirty.message).toContain('README.md');

    // Main moves on in a way the branch disagrees with.
    mkdirSync(join(r.root, 'src'), { recursive: true });
    writeFileSync(join(r.root, 'src', 'link.ts'), 'export const TTL_MINUTES = 60;\n');
    r.s.git('add', '.');
    r.s.git('commit', '-q', '-m', 'an hour');
    const head = git(r.root, 'rev-parse', 'HEAD');
    const conflict = await refusal(planLanding(r.optionsFor()));
    expect(conflict.code).toBe('LAND_BLOCKED');
    expect(conflict.message).toContain('conflicts with main in src/link.ts');
    expect(conflict.hint).toContain('clara request-changes APP-1');
    expect(git(r.root, 'rev-parse', 'HEAD')).toBe(head);
  });
});

describe('nothing to land', () => {
  it('when the board says none, the branch is not here, or it has nothing new', async () => {
    const none = await repo({ onApprove: 'none' });
    expect(await planLanding(none.optionsFor())).toEqual({
      how: 'none',
      why: 'The board lands nothing on approval (conductor.on_approve).',
      expected: false,
    });
    expect(await land(none.optionsFor(), await planLanding(none.optionsFor()))).toMatchObject({
      how: 'none',
    });

    const r = await repo({ onApprove: 'merge' });
    r.s.git('merge', '-q', '--ff-only', RUN_BRANCH);
    expect(await planLanding(r.optionsFor())).toEqual({
      how: 'none',
      why: `${RUN_BRANCH} has nothing that main lacks.`,
      expected: true,
    });
    r.s.git('branch', '-q', '-D', RUN_BRANCH);
    expect(await planLanding(r.optionsFor())).toEqual({
      how: 'none',
      why: `Its branch ${RUN_BRANCH} is not in this repository.`,
      expected: true,
    });
  });

  it('refuses a base branch the repository does not have', async () => {
    const r = await repo({ onApprove: 'merge' });
    await r.s.ok(['config', 'conductor.base_branch', 'trunk']);
    const error = await refusal(planLanding(r.optionsFor()));
    expect(error.code).toBe('LAND_BLOCKED');
    expect(error.message).toContain('The base branch trunk is not in this repository');
  });
});
