/**
 * Landing per epic (D-179), against real git, a bare repository standing in for the remote,
 * and the fake `gh`: each ticket of an epic starts from the epic's branch and merges into it
 * on approval, and the epic lands on the base branch as one pull request, or one merge, once
 * its last ticket is in. A ticket with no epic lands as it always did.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { approveAndLand } from '../../library/conductor/approve.js';
import { type LandOptions, landEpic, planLanding } from '../../library/conductor/land.js';
import { startingPoint } from '../../library/conductor/worktree.js';
import { systemEnv } from '../../library/env.js';
import { type ClaraError, isClaraError } from '../../library/errors.js';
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
const EPIC_BRANCH = 'clara/epic/APP-1';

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

/** A board that lands per epic: epic APP-1 with APP-2 and APP-3 in it, and APP-4 outside. */
async function epicRepo(onApprove: 'pr' | 'merge' = 'pr') {
  const s = cliSession({ git: true });
  writeFileSync(join(s.dir, 'README.md'), '# app\n');
  s.git('add', 'README.md');
  s.git('commit', '-q', '-m', 'readme');
  const home = tempDir('clara-epic-');
  const remote = join(home, 'remote.git');
  s.git('init', '-q', '--bare', remote);
  s.git('remote', 'add', 'origin', remote);
  await s.ok(['init', '--yes', '--key', 'APP']);
  await s.ok(['config', 'conductor.on_approve', onApprove]);
  await s.ok(['config', 'conductor.land_per', 'epic']);
  const dir = join(s.dir, '.clara');
  const session: Session = {
    storage: diskStorage(dir),
    local: diskLocalStore(dir),
    env: systemEnv(),
  };
  const create = (input: Record<string, unknown>) => execute(ticketCreate, session, BY, input);
  await create({ title: 'Sign in', type: 'epic' });
  await create({ title: 'Send the link', epic: 'APP-1' });
  await create({ title: 'Expire the link', epic: 'APP-1' });
  await create({ title: 'Fix the footer' });

  const log = join(home, 'gh.jsonl');
  const optionsFor = (ticket: string): LandOptions => ({
    root: s.dir,
    home,
    session,
    env: { ...process.env, FAKE_GH_LOG: log },
    by: BY,
    ticket,
    gh: fakeGh(),
  });
  const board = () => loadBoard(session.storage);
  const ticket = async (id: string) => (await board()).tickets.get(id) as Ticket;

  /** Does the ticket's work as a run would: a branch from where it starts, one commit, handed in. */
  async function work(id: string, file: string): Promise<string> {
    const config = (await board()).config;
    const from = startingPoint(s.dir, config, await ticket(id));
    const branch = `clara/${id}-work`;
    s.git('switch', '-q', '-c', branch, from);
    writeFileSync(join(s.dir, file), `${id}\n`);
    s.git('add', file);
    s.git('commit', '-q', '-m', `${id}: work`);
    const commit = git(s.dir, 'rev-parse', 'HEAD');
    s.git('switch', '-q', 'main');
    await execute(ticketClaim, session, AGENT, { id });
    await execute(ticketComplete, session, AGENT, {
      id,
      summary: `Did ${id}'s part, which fixes APP-9.`,
      commit,
      branch,
    });
    return commit;
  }

  async function approve(id: string) {
    return approveAndLand(optionsFor(id), 'in_review', () =>
      execute(ticketApprove, session, BY, { id }),
    );
  }

  function calls(): { args: string[]; body: string | null }[] {
    if (!existsSync(log)) return [];
    return readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  }

  return { s, root: s.dir, remote, session, optionsFor, ticket, work, approve, calls };
}

describe('land_per epic', { timeout: 90_000 }, () => {
  it("gathers an epic's tickets on its branch, then opens one pull request for the epic", async () => {
    const r = await epicRepo('pr');
    const main = git(r.root, 'rev-parse', 'main');

    // The first ticket of the epic makes the epic's branch from the base branch.
    const first = await r.work('APP-2', 'send.ts');
    expect(git(r.root, 'rev-parse', EPIC_BRANCH)).toBe(main);
    const plan = await planLanding(r.optionsFor('APP-2'));
    expect(plan).toMatchObject({
      how: 'epic',
      id: 'APP-2',
      base: EPIC_BRANCH,
      epic: 'APP-1',
      commit: first,
      commits: 1,
      push: true,
    });

    const one = await r.approve('APP-2');
    expect(one.failure).toBeUndefined();
    expect(one.landed).toMatchObject({
      how: 'epic',
      epic: 'APP-1',
      target: EPIC_BRANCH,
      pushed: true,
      deleted: true,
    });
    expect(one.landed).not.toHaveProperty('landed');
    // Merged into the epic's branch, which is pushed; the base branch is as it was.
    const tip = git(r.root, 'rev-parse', EPIC_BRANCH);
    expect(git(r.root, 'rev-list', '--parents', '-n', '1', tip).split(' ')).toEqual([
      tip,
      main,
      first,
    ]);
    expect(git(r.root, 'rev-parse', 'main')).toBe(main);
    expect(git(r.remote, 'rev-parse', `refs/heads/${EPIC_BRANCH}`)).toBe(tip);
    // No pull request for the ticket, and the branch Clara made for it is gone.
    expect(r.calls().filter((call) => call.args[0] === 'pr')).toEqual([]);
    expect((await r.ticket('APP-2')).pr).toBeUndefined();
    expect(git(r.root, 'branch', '--list', 'clara/APP-2-work')).toBe('');

    // The next ticket starts from the epic's branch, with the first one's work in it.
    await r.work('APP-3', 'expire.ts');
    expect(git(r.root, 'show', 'clara/APP-3-work:send.ts')).toBe('APP-2');

    // The epic's last ticket lands the epic: one pull request from its branch into main.
    const two = await r.approve('APP-3');
    expect(two.failure).toBeUndefined();
    expect(two.landed).toMatchObject({
      how: 'epic',
      pushed: true,
      landed: { how: 'pr', branch: EPIC_BRANCH, url: 'https://github.com/acme/app/pull/7' },
    });
    expect((await r.ticket('APP-1')).pr).toBe('https://github.com/acme/app/pull/7');
    const create = r.calls().find((call) => call.args[0] === 'pr');
    expect(create?.args).toEqual([
      'pr',
      'create',
      '--base',
      'main',
      '--head',
      EPIC_BRANCH,
      '--title',
      'APP-1: Sign in',
      '--body-file',
      '-',
    ]);
    const body = create?.body ?? '';
    expect(body).toContain('**Epic:** APP-1 · Sign in');
    expect(body).toContain('- **APP-2** · Send the link');
    expect(body).toContain('- **APP-3** · Expire the link');
    expect(body).toContain("Did APP-2's part, which fixes​ APP-9.");
    expect(body).toMatch(/^Closes APP-2$/m);
    expect(body).toMatch(/^Closes APP-3$/m);
    expect(body).toMatch(/^Closes APP-1$/m);
    expect(body).not.toMatch(/fixes APP-9/);
    expect(git(r.remote, 'ls-tree', '--name-only', EPIC_BRANCH).split('\n')).toEqual(
      expect.arrayContaining(['send.ts', 'expire.ts']),
    );

    // Landing the epic again finds its pull request.
    expect(await landEpic(r.optionsFor('APP-1'))).toMatchObject({
      how: 'none',
      why: 'It has a pull request already: https://github.com/acme/app/pull/7',
    });
  });

  it('lands a ticket outside any epic as it always did', async () => {
    const r = await epicRepo('pr');
    const commit = await r.work('APP-4', 'footer.ts');
    expect(git(r.root, 'branch', '--list', 'clara/epic/*')).toBe('');
    expect(await planLanding(r.optionsFor('APP-4'))).toMatchObject({
      how: 'pr',
      base: 'main',
      commit,
    });
  });

  it('merges the epic into the base branch once its last ticket is in, under on_approve merge', async () => {
    const r = await epicRepo('merge');
    await r.work('APP-2', 'send.ts');
    const one = await r.approve('APP-2');
    expect(one.landed).toMatchObject({ how: 'epic', pushed: false });
    expect(existsSync(join(r.root, 'send.ts'))).toBe(false);

    await r.work('APP-3', 'expire.ts');
    const two = await r.approve('APP-3');
    expect(two.failure).toBeUndefined();
    expect(two.landed).toMatchObject({
      how: 'epic',
      landed: { how: 'merge', branch: EPIC_BRANCH, base: 'main', deleted: true },
    });
    expect(readFileSync(join(r.root, 'send.ts'), 'utf8')).toBe('APP-2\n');
    expect(readFileSync(join(r.root, 'expire.ts'), 'utf8')).toBe('APP-3\n');
    expect(git(r.root, 'branch', '--list', EPIC_BRANCH)).toBe('');
    expect(git(r.root, 'log', '-1', '--format=%s')).toBe('Merge APP-1: Sign in');
  });

  it('refuses a ticket that conflicts with the work on its epic branch, before anything changes', async () => {
    const r = await epicRepo('pr');
    await r.work('APP-2', 'same.ts');
    // APP-3 started before APP-2 landed, and touches the same file.
    await r.work('APP-3', 'same.ts');
    await r.approve('APP-2');
    const tip = git(r.root, 'rev-parse', EPIC_BRANCH);
    const error = await refusal(planLanding(r.optionsFor('APP-3')));
    expect(error.code).toBe('LAND_BLOCKED');
    expect(error.message).toContain(`conflicts with ${EPIC_BRANCH} in same.ts`);
    expect(git(r.root, 'rev-parse', EPIC_BRANCH)).toBe(tip);
    expect((await r.ticket('APP-3')).status).toBe('in_review');
  });

  it('lands an epic early with clara land, and refuses a ticket that is not an epic', async () => {
    const r = await epicRepo('pr');
    await r.work('APP-2', 'send.ts');
    await r.approve('APP-2');
    expect(await landEpic(r.optionsFor('APP-1'))).toMatchObject({
      how: 'pr',
      branch: EPIC_BRANCH,
    });
    const body = r.calls().find((call) => call.args[0] === 'pr')?.body ?? '';
    expect(body).toContain('- **APP-2** · Send the link');
    expect(body).not.toContain('APP-3');

    const error = await refusal(landEpic(r.optionsFor('APP-2')));
    expect(error.code).toBe('LAND_BLOCKED');
    expect(error.message).toContain('APP-2 is not an epic');
  });

  it('lands an epic from the command line, and tells a person what an approval did', async () => {
    const r = await epicRepo('merge');
    await r.work('APP-2', 'send.ts');
    const approved = await r.s.ok(['approve', 'APP-2']);
    expect(approved).toContain(`into ${EPIC_BRANCH}`);
    expect(approved).toContain('It lands with APP-1');

    const landed = await r.s.ok(['land', '1']);
    expect(landed).toContain(`Merged ${EPIC_BRANCH} into main`);
    expect(readFileSync(join(r.root, 'send.ts'), 'utf8')).toBe('APP-2\n');

    // Nothing is left on the epic's branch to land.
    expect(await r.s.ok(['land', 'APP-1'])).toContain('Nothing landed');
    // An agent cannot land an epic.
    const agent = await r.s.clara(['land', 'APP-1'], { env: { CLARA_ACTOR: AGENT } });
    expect(agent.code).not.toBe(0);
    expect(agent.err).toContain("cannot land an epic: landing is a person's to do");
  });
});
