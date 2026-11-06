/**
 * Approving in the browser (D9, D-115): through `clara serve`, a person's approval lands the
 * work as `clara approve` does, against real git and the fake `gh`. Whatever would stop the
 * landing refuses the approval before anything changes; an app with no checkout to land in,
 * as the hosted one, only approves.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { landingApprover } from '../../library/conductor/approve.js';
import { BY, landingRepo } from '../helpers/landing.js';
import { testServer } from '../helpers/server.js';

type Repo = Awaited<ReturnType<typeof landingRepo>>;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    .toString()
    .trim();
}

/** The board of `r` served as `clara serve` serves it, to `actor`, with gh's mode set. */
function served(r: Repo, actor = BY, ghMode?: string) {
  const { root, home, env, gh } = r.optionsFor(
    ghMode === undefined ? {} : { FAKE_GH_MODE: ghMode },
  );
  return testServer(r, {
    actor,
    approve: landingApprover({ root, home, env, ...(gh !== undefined && { gh }) }),
  });
}

// Each landing starts git several times and the fake gh, a node process, more than once: while
// the whole suite runs under coverage, that has taken longer than the default 20 seconds.
describe('approving through clara serve', { timeout: 60_000 }, () => {
  it('merges the work into the base checkout, and answers what it did', async () => {
    const r = await landingRepo({ onApprove: 'merge' });
    const { status, body } = await served(r).op('ticket.approve', { id: 'APP-1' });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      changed: true,
      value: {
        ticket: { id: 'APP-1', status: 'done' },
        landed: { how: 'merge', branch: r.branch, base: 'main', deleted: true },
      },
    });
    expect(git(r.root, 'log', '-1', '--format=%s')).toBe('Merge APP-1: Sign in with a link');
  });

  it('opens a pull request when the board lands work that way', async () => {
    const r = await landingRepo();
    const { body } = await served(r).op('ticket.approve', { id: 'APP-1', note: 'Looks right.' });
    expect(body.value).toMatchObject({
      ticket: { status: 'done' },
      landed: { how: 'pr', branch: r.branch, existed: false },
    });
    expect(r.calls().map((call) => call.args.slice(0, 2))).toContainEqual(['pr', 'create']);
  });

  it('refuses before approving when the work could not land, and changes nothing', async () => {
    const r = await landingRepo({ onApprove: 'merge' });
    writeFileSync(join(r.root, 'README.md'), '# app, edited and not committed\n');
    const { status, body } = await served(r).op('ticket.approve', { id: 'APP-1' });
    expect(status).toBe(409);
    expect(body.error?.code).toBe('LAND_BLOCKED');
    expect((await r.ticket()).status).toBe('in_review');
  });

  it('keeps the approval when landing fails part way, and lands it when approved again', async () => {
    const r = await landingRepo();
    const failed = await served(r, BY, 'fail').op('ticket.approve', { id: 'APP-1' });
    expect(failed.status).toBe(500);
    expect(failed.body.error?.code).toBe('LAND_FAILED');
    expect(failed.body.error?.hint).toContain('clara approve APP-1');
    expect((await r.ticket()).status).toBe('done');

    // Approved already, it is only landed: the board itself does not change.
    const again = await served(r).op('ticket.approve', { id: 'APP-1' });
    expect(again.body).toMatchObject({
      ok: true,
      changed: false,
      events: [],
      value: { ticket: { status: 'done' }, landed: { how: 'pr' } },
    });
  });

  it('says a ticket done and landed has nothing left to approve', async () => {
    const r = await landingRepo({ onApprove: 'merge' });
    const server = served(r);
    await server.op('ticket.approve', { id: 'APP-1' });
    const { status, body } = await server.op('ticket.approve', { id: 'APP-1' });
    expect(status).toBe(409);
    expect(body.error?.code).toBe('APPROVE_STATUS');
    expect(body.error?.message).toContain('nothing left to land');
  });

  it('leaves landing to a person: an agent’s approval goes to the operation alone', async () => {
    const r = await landingRepo({ onApprove: 'merge' });
    const head = git(r.root, 'rev-parse', 'HEAD');
    const { body } = await served(r, 'agent:codex').op('ticket.approve', { id: 'APP-1' });
    // The board's rules say a person reviews here, so the operation refuses it.
    expect(body.ok).toBe(false);
    expect(body.error?.code).not.toMatch(/^LAND_/);
    expect(git(r.root, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('only approves where there is no checkout to land in, as in the hosted app', async () => {
    const r = await landingRepo({ onApprove: 'merge' });
    const head = git(r.root, 'rev-parse', 'HEAD');
    const { body } = await testServer(r).op('ticket.approve', { id: 'APP-1' });
    expect(body).toMatchObject({ ok: true, value: { ticket: { status: 'done' } } });
    expect(body.value).not.toHaveProperty('landed');
    expect(git(r.root, 'rev-parse', 'HEAD')).toBe(head);
  });
});
