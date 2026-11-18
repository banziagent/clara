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
import { land, planLanding } from '../../library/conductor/land.js';
import { worktreeFolder } from '../../library/conductor/worktree.js';
import { type ClaraError, isClaraError } from '../../library/errors.js';
import { loadLog } from '../../library/log/log.js';
import { idsClosed } from '../../library/rules/sync.js';
import { AGENT, BY, landingRepo, RUN_BRANCH } from '../helpers/landing.js';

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

// Landing starts git several times and the fake gh, a node process, more than once: under the
// whole suite with coverage, a test here has taken longer than the default 20 seconds.
describe('on_approve pr', { timeout: 60_000 }, () => {
  it('pushes the branch and opens a pull request with a body made from the ticket', async () => {
    const r = await landingRepo();
    const plan = await planLanding(r.optionsFor());
    expect(plan).toEqual({
      how: 'pr',
      id: 'APP-1',
      branch: RUN_BRANCH,
      commit: r.commit,
      base: 'main',
      commits: 1,
    });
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

  it("closes no other ticket with the ticket's title, whether it lands as a pull request or a merge", async () => {
    const title = 'Sign in, which fixes APP-2 too';
    const pr = await landingRepo({ title });
    const plan = await planLanding(pr.optionsFor());
    await pr.approve();
    await land(pr.optionsFor(), plan);
    const titled = pr.calls()[1]?.args[(pr.calls()[1]?.args.indexOf('--title') as number) + 1];
    // GitHub makes the title a squash merge's subject, which sync reads (D-129).
    expect(titled).toBe('APP-1: Sign in, which fixes\u200b APP-2 too');
    expect(idsClosed(titled as string, 'APP')).toEqual([]);

    const merged = await landingRepo({ title, onApprove: 'merge' });
    const planned = await planLanding(merged.optionsFor());
    await merged.approve();
    await land(merged.optionsFor(), planned);
    const subject = git(merged.root, 'log', '-1', '--format=%s');
    expect(subject.replaceAll('\u200b', '')).toBe(`Merge APP-1: ${title}`);
    expect(idsClosed(subject, 'APP')).toEqual([]);
  });

  it('takes the pull request gh says is already open for the branch', async () => {
    const r = await landingRepo();
    const plan = await planLanding(r.optionsFor());
    await r.approve();
    const landed = await land(r.optionsFor({ FAKE_GH_MODE: 'exists' }), plan);
    expect(landed).toMatchObject({ url: 'https://github.com/acme/app/pull/3', existed: true });
    expect((await r.ticket()).pr).toBe('https://github.com/acme/app/pull/3');
  });

  it('fails with what gh said when it cannot open one, and approving again lands it', async () => {
    const r = await landingRepo();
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

  it('refuses before anything changes without a remote', async () => {
    const lonely = await landingRepo({ remote: false });
    const noRemote = await refusal(planLanding(lonely.optionsFor()));
    expect(noRemote.code).toBe('LAND_BLOCKED');
    expect(noRemote.message).toContain('no remote named origin');
    expect(noRemote.hint).toContain('conductor.on_approve merge');
  });

  it('refuses before anything changes without a gh that starts', async () => {
    const r = await landingRepo();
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

describe('on_approve merge', { timeout: 60_000 }, () => {
  it('merges into the clean base checkout, then removes the run worktree and branch', async () => {
    const r = await landingRepo({ onApprove: 'merge' });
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
    const r = await landingRepo({ onApprove: 'merge', branch: 'feature/sign-in' });
    const landed = await land(r.optionsFor(), await planLanding(r.optionsFor()));
    expect(landed).toMatchObject({ how: 'merge', deleted: false });
    expect(git(r.root, 'branch', '--list', 'feature/sign-in')).toContain('feature/sign-in');
  });

  it('refuses a checkout on another branch, with changes, or a branch that conflicts', async () => {
    const r = await landingRepo({ onApprove: 'merge' });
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

/** A commit on the run's branch after the work was handed in, as another agent could make. */
function moveOn(r: Awaited<ReturnType<typeof landingRepo>>, branch = RUN_BRANCH): string {
  r.s.git('switch', '-q', branch);
  writeFileSync(join(r.root, 'later.txt'), 'never checked\n');
  r.s.git('add', 'later.txt');
  r.s.git('commit', '-q', '-m', 'later');
  const later = git(r.root, 'rev-parse', 'HEAD');
  r.s.git('switch', '-q', 'main');
  return later;
}

describe('what lands is what was handed in', { timeout: 60_000 }, () => {
  it('refuses a branch that moved since, before anything changes', async () => {
    const r = await landingRepo();
    const later = moveOn(r);
    const moved = await refusal(planLanding(r.optionsFor()));
    expect(moved.code).toBe('LAND_BLOCKED');
    expect(moved.message).toBe(
      `${RUN_BRANCH} is at ${later.slice(0, 12)} now, not at ${r.commit.slice(0, 12)}, the commit APP-1 was handed in on and checked.`,
    );
    expect(moved.hint).toContain('clara request-changes APP-1');
    expect(git(r.remote, 'branch', '--list')).toBe('');
    expect(r.calls()).toEqual([]);

    // Put back where it was handed in, it lands.
    r.s.git('branch', '-f', RUN_BRANCH, r.commit);
    expect(await planLanding(r.optionsFor())).toMatchObject({ how: 'pr', commit: r.commit });
  });

  it('lands the branch it was handed in on, whatever the ticket names later', async () => {
    const r = await landingRepo({ onApprove: 'merge' });
    const elsewhere = 'spike/other';
    r.s.git('branch', elsewhere, RUN_BRANCH);
    moveOn(r, elsewhere);
    await r.s.ok(['edit', 'APP-1', '--branch', elsewhere]);
    expect((await r.ticket()).branch).toBe(elsewhere);
    expect(await planLanding(r.optionsFor())).toMatchObject({
      how: 'merge',
      branch: RUN_BRANCH,
      commit: r.commit,
    });
  });

  it('pushes the commit planned, not what the branch gained after', async () => {
    const r = await landingRepo();
    const plan = await planLanding(r.optionsFor());
    moveOn(r);
    await r.approve();
    await land(r.optionsFor(), plan);
    expect(git(r.remote, 'rev-parse', `refs/heads/${RUN_BRANCH}`)).toBe(r.commit);
    // The branch follows the remote's, for a push by hand later.
    expect(git(r.root, 'rev-parse', '--abbrev-ref', `${RUN_BRANCH}@{upstream}`)).toBe(
      `origin/${RUN_BRANCH}`,
    );
  });

  it('merges the commit planned, not what the branch gained after', async () => {
    const r = await landingRepo({ onApprove: 'merge' });
    const plan = await planLanding(r.optionsFor());
    moveOn(r);
    await r.approve();
    const landed = await land(r.optionsFor(), plan);
    if (landed.how !== 'merge') throw new Error('expected a merge');
    expect(git(r.root, 'rev-parse', `${landed.commit}^2`)).toBe(r.commit);
    expect(existsSync(join(r.root, 'later.txt'))).toBe(false);
  });
});

describe('nothing to land', { timeout: 60_000 }, () => {
  it('when the board says none, the branch is not here, or it has nothing new', async () => {
    const none = await landingRepo({ onApprove: 'none' });
    expect(await planLanding(none.optionsFor())).toEqual({
      how: 'none',
      why: 'The board lands nothing on approval (conductor.on_approve).',
      expected: false,
    });
    expect(await land(none.optionsFor(), await planLanding(none.optionsFor()))).toMatchObject({
      how: 'none',
    });

    const r = await landingRepo({ onApprove: 'merge' });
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
    const r = await landingRepo({ onApprove: 'merge' });
    await r.s.ok(['config', 'conductor.base_branch', 'trunk']);
    const error = await refusal(planLanding(r.optionsFor()));
    expect(error.code).toBe('LAND_BLOCKED');
    expect(error.message).toContain('The base branch trunk is not in this repository');
  });
});
