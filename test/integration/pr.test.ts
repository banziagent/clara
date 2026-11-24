/**
 * A ticket's pull request (D-162): what gh says of it is kept on this machine, a merged one
 * approves its ticket in review, and approving a ticket whose pull request is open merges it at
 * the commit that was handed in. gh is the fake in test/fixtures, which reaches no network.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { land, planLanding } from '../../library/conductor/land.js';
import { checkPullRequests } from '../../library/conductor/pr-watch.js';
import { isClaraError } from '../../library/errors.js';
import type { Event } from '../../library/model/types.js';
import { execute } from '../../library/ops/engine.js';
import { prList, ticketMerged } from '../../library/ops/prs.js';
import { ticketUpdate } from '../../library/ops/tickets.js';
import { fakeGh } from '../helpers/agents.js';
import { BY, landingRepo } from '../helpers/landing.js';

const PR = 'https://github.com/acme/app/pull/41';

async function repoWithPullRequest(pr = PR) {
  const r = await landingRepo();
  await execute(ticketUpdate, r.session, BY, { id: 'APP-1', pr });
  const log = join(r.home, 'gh.jsonl');
  const watch = (env: Record<string, string> = {}) =>
    checkPullRequests({
      root: r.root,
      session: r.session,
      actor: BY,
      env: { ...process.env, FAKE_GH_LOG: log, ...env },
      gh: fakeGh(),
    });
  const events = (): Event[] => {
    const folder = join(r.root, '.clara', 'activity');
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
      .filter((name) => name.endsWith('.jsonl'))
      .flatMap((name) => readFileSync(join(folder, name), 'utf8').trim().split('\n'))
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Event);
  };
  return { ...r, watch, events };
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (isClaraError(error)) return error.code;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('watching pull requests', () => {
  it('keeps what gh says of an open pull request, and changes nothing on the board', async () => {
    const r = await repoWithPullRequest();
    const check = await r.watch({ FAKE_GH_CHECKS: 'failing' });
    expect(check).toMatchObject({ asked: 1, approved: [] });
    expect((await r.ticket()).status).toBe('in_review');

    const { prs } = (await execute(prList, r.session, BY, {})).value;
    expect(prs).toEqual([
      expect.objectContaining({
        ticket: 'APP-1',
        ref: PR,
        number: 41,
        url: PR,
        state: 'open',
        checks: 'failing',
      }),
    ]);
    const view = r.calls().find((call) => call.args[1] === 'view');
    expect(view?.args).toEqual([
      'pr',
      'view',
      PR,
      '--json',
      'number,url,state,headRefOid,mergedAt,mergedBy,statusCheckRollup',
    ]);
    expect(view?.env.GH_PROMPT_DISABLED).toBe('1');
  });

  it('approves a ticket in review when its pull request is merged, crediting who merged it', async () => {
    const r = await repoWithPullRequest();
    const check = await r.watch({ FAKE_GH_PR_STATE: 'MERGED', FAKE_GH_MERGED_BY: 'grace-h' });
    expect(check.approved).toEqual(['APP-1']);
    const ticket = await r.ticket();
    expect(ticket.status).toBe('done');
    expect(ticket.completed).toBeDefined();
    const approved = r.events().filter((event) => event.kind === 'approved');
    expect(approved).toHaveLength(1);
    expect(approved[0]).toMatchObject({
      actor: 'system',
      ticket: 'APP-1',
      data: { from: 'in_review', to: 'done', via: 'pr', pr: PR, merged_by: 'grace-h' },
    });

    // Asking again finds it done: nothing is approved twice.
    expect((await r.watch({ FAKE_GH_PR_STATE: 'MERGED' })).approved).toEqual([]);
    expect(r.events().filter((event) => event.kind === 'approved')).toHaveLength(1);
  });

  it('approves nothing when the board turned it off, and still shows the merge', async () => {
    const r = await repoWithPullRequest();
    await r.s.ok(['config', 'review.merged_pr_approves', 'false']);
    const check = await r.watch({ FAKE_GH_PR_STATE: 'MERGED' });
    expect(check.approved).toEqual([]);
    expect(check.known[0]?.state).toBe('merged');
    expect((await r.ticket()).status).toBe('in_review');
  });

  it('learns nothing, and fails nothing, when gh cannot say', async () => {
    const r = await repoWithPullRequest();
    expect(await r.watch({ FAKE_GH_PR_STATE: 'GONE' })).toEqual({
      asked: 1,
      known: [],
      approved: [],
    });
    const missing = await checkPullRequests({
      root: r.root,
      session: r.session,
      actor: BY,
      env: process.env,
      gh: { command: join(r.home, 'no-such-gh'), args: [] },
    });
    expect(missing.known).toEqual([]);
    expect((await r.ticket()).status).toBe('in_review');
  });

  it('never passes gh a pull request that is not a number or an address on github.com', async () => {
    const r = await repoWithPullRequest();
    for (const hostile of [
      'https://github.example/acme/app/pull/41',
      'https://github.com/acme/app/pull/41?x=--repo',
      'https://github.com/acme/app/issues/41',
      'https://github.com/acme/app/pull/41/../../../evil',
    ]) {
      await execute(ticketUpdate, r.session, BY, { id: 'APP-1', pr: hostile });
      expect(await r.watch()).toMatchObject({ asked: 1, known: [], approved: [] });
    }
    expect(r.calls().filter((call) => call.args[0] === 'pr')).toEqual([]);
  });

  it('keeps ticket.merged to the pull request the ticket names, in review', async () => {
    const r = await repoWithPullRequest();
    const merged = (pr: string, id = 'APP-1') =>
      execute(ticketMerged, r.session, BY, { id, pr, url: PR, merged_by: 'octocat' });
    expect(await refusal(merged('https://github.com/acme/app/pull/42'))).toBe('INVALID_INPUT');
    // Only a person's session records it; an agent cannot claim a merge.
    expect(
      await refusal(
        execute(ticketMerged, r.session, 'agent:claude', { id: 'APP-1', pr: PR, url: PR }),
      ),
    ).not.toBe('');
    expect((await r.ticket()).status).toBe('in_review');
    await merged(PR);
    expect((await r.ticket()).status).toBe('done');
    expect(await refusal(merged(PR))).toBe('APPROVE_STATUS');
  });
});

describe('approving a ticket whose pull request is open', () => {
  it('merges the pull request at the commit that was handed in', async () => {
    const r = await repoWithPullRequest();
    const options = r.optionsFor({ FAKE_GH_PR_HEAD: r.commit });
    const plan = await planLanding(options);
    expect(plan).toMatchObject({ how: 'pr-merge', id: 'APP-1', head: r.commit });
    await r.approve();
    expect(await land(options, plan)).toEqual({ how: 'pr-merge', url: PR, number: 41 });
    const merge = r.calls().find((call) => call.args[1] === 'merge');
    expect(merge?.args).toEqual(['pr', 'merge', PR, '--squash', '--match-head-commit', r.commit]);
    expect(merge?.env.GH_PROMPT_DISABLED).toBe('1');
    expect((await r.ticket()).status).toBe('done');

    // Approved already, the pull request is the person's: approving again lands nothing.
    expect(await planLanding(options)).toMatchObject({ how: 'none', expected: true });
  });

  it('refuses before approving when the pull request moved after the hand-in', async () => {
    const r = await repoWithPullRequest();
    expect(await refusal(planLanding(r.optionsFor({ FAKE_GH_PR_HEAD: 'b'.repeat(40) })))).toBe(
      'LAND_BLOCKED',
    );
    expect((await r.ticket()).status).toBe('in_review');
    expect(r.calls().filter((call) => call.args[1] === 'merge')).toEqual([]);
  });

  it('lands nothing when the pull request is merged or closed already', async () => {
    const r = await repoWithPullRequest();
    expect(await planLanding(r.optionsFor({ FAKE_GH_PR_STATE: 'MERGED' }))).toEqual({
      how: 'none',
      why: `Its pull request is merged already: ${PR}`,
      expected: true,
    });
    expect(await planLanding(r.optionsFor({ FAKE_GH_PR_STATE: 'CLOSED' }))).toEqual({
      how: 'none',
      why: `Its pull request is closed without merging: ${PR}`,
      expected: true,
    });
  });

  it('says how to finish when gh refuses the merge after the approval', async () => {
    const r = await repoWithPullRequest();
    const options = r.optionsFor({ FAKE_GH_PR_HEAD: r.commit, FAKE_GH_MERGE: 'fail' });
    const plan = await planLanding(options);
    await r.approve();
    let said: unknown;
    try {
      await land(options, plan);
    } catch (error) {
      said = error;
    }
    expect(isClaraError(said) && said.code).toBe('LAND_FAILED');
    expect(isClaraError(said) && said.hint).toContain(`merge ${PR} on GitHub`);
    expect((await r.ticket()).status).toBe('done');
  });
});
