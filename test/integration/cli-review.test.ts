/**
 * Review as a person types it (D9): `clara review` after a real run of the fake agent, then
 * `clara approve` landing the work as a pull request (pushed to a bare repository, opened with
 * a fake `gh`) or as a local merge, and `clara reject` discarding the run's worktree and branch
 * only after a yes.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { worktreeFolder } from '../../library/conductor/worktree.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const CHECK = `import { readFileSync } from 'node:fs';
const text = readFileSync('work/' + process.env.CLARA_TICKET + '.txt', 'utf8');
if (text.includes('broken')) process.exit(1);
console.log('1 passed');
`;

interface Handed {
  s: CliSession;
  home: string;
  env: Record<string, string>;
  /** The branch the run made and handed in. */
  branch: string;
  /** The folder of the run's worktree. */
  tree: string;
  clara(
    args: string[],
    extra?: Record<string, string>,
    tty?: boolean,
  ): ReturnType<CliSession['clara']>;
  ticket(): Promise<{ status: string; pr?: string; assignee?: string }>;
  ghCalls(): { args: string[]; body: string | null }[];
}

/** A board whose first ticket an agent worked through to review, with its checks passed. */
async function handedIn(onApprove: 'pr' | 'merge' | 'none', remote = true): Promise<Handed> {
  const s = cliSession({ git: true });
  writeFileSync(join(s.dir, 'check.mjs'), CHECK);
  s.git('add', 'check.mjs');
  s.git('commit', '-q', '-m', 'the check');
  const home = tempDir('clara-review-');
  const env = { CLARA_HOME: home, FAKE_GH_LOG: join(home, 'gh.jsonl') };
  if (remote) {
    s.git('init', '-q', '--bare', join(home, 'remote.git'));
    s.git('remote', 'add', 'origin', join(home, 'remote.git'));
  }
  await s.ok(['init', '--yes', '--key', 'APP'], { env });
  await s.ok(['config', 'routing', JSON.stringify([{ agent: 'claude' }])], { env });
  await s.ok(['config', 'conductor.on_approve', onApprove], { env });
  await s.ok(
    [
      'config',
      'checks',
      JSON.stringify([{ name: 'test', run: `"${process.execPath}" check.mjs` }]),
    ],
    { env },
  );
  await s.ok(
    [
      'add',
      'Store the sign-in tokens',
      '--criteria',
      'Tokens are stored hashed',
      '--description',
      'Ask @octocat; this fixes #12.',
    ],
    { env },
  );
  await s.ok(['trust', '--yes'], { env });
  const started = await s.clara(['start', 'APP-1'], {
    env: { ...env, FAKE_AGENT_LOG: join(home, 'fake-agent.jsonl') },
  });
  expect(started.code, started.err).toBe(0);

  const clara: Handed['clara'] = (args, extra = {}, tty = false) =>
    s.clara(args, { env: { ...env, ...extra }, tty });
  const shown = JSON.parse((await clara(['show', 'APP-1', '--json'])).out) as {
    ticket: { branch: string };
  };
  return {
    s,
    home,
    env,
    branch: shown.ticket.branch,
    tree: worktreeFolder(home, s.dir, 'APP-1'),
    clara,
    async ticket() {
      return (
        JSON.parse((await clara(['show', 'APP-1', '--json'])).out) as {
          ticket: { status: string; pr?: string; assignee?: string };
        }
      ).ticket;
    },
    ghCalls() {
      if (!existsSync(env.FAKE_GH_LOG)) return [];
      return readFileSync(env.FAKE_GH_LOG, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { args: string[]; body: string | null });
    },
  };
}

const hasBranch = (s: CliSession, branch: string) =>
  s.git('branch', '--list', branch).trim() !== '';

// Each board starts a real run of the fake agent, with Clara's MCP server from source.
describe('clara review', { timeout: 120_000 }, () => {
  it('shows what the run handed in: summary, checks on its commit, criteria and changes', async () => {
    const h = await handedIn('pr');
    expect(h.branch).toMatch(/^clara\/APP-1-/);
    const shown = await h.clara(['review', 'APP-1']);
    expect(shown.code, shown.err).toBe(0);
    expect(shown.out).toContain('APP-1  Store the sign-in tokens');
    expect(shown.out).toMatch(/Handed in by agent:claude, /);
    expect(shown.out).toContain(`branch ${h.branch}`);
    expect(shown.out).toMatch(/Checks on [0-9a-f]{12}: passed/);
    expect(shown.out).toMatch(/✓ test/);
    expect(shown.out).toContain('Acceptance criteria 0 of 1 met');
    expect(shown.out).toContain('[ ] Tokens are stored hashed');
    expect(shown.out).toMatch(/Changes .* 1 file, \+\d+/);
    expect(shown.out).toContain('work/APP-1.txt');
    expect(shown.out).toContain(`git diff main...${h.branch}`);
    expect(shown.out).toContain('clara approve APP-1  moves it to done, and opens a pull request');

    const json = JSON.parse((await h.clara(['review', 'APP-1', '--json'])).out);
    expect(json.handed_in).toMatchObject({ actor: 'agent:claude', branch: h.branch });
    expect(json.checks).toMatchObject({ passed: true, missing: [] });
    expect(json.changes.files).toEqual([expect.objectContaining({ path: 'work/APP-1.txt' })]);

    // Reading changes nothing.
    expect((await h.ticket()).status).toBe('in_review');
  });

  it('says when nothing was handed in yet', async () => {
    const s = cliSession();
    await s.ok(['init', '--yes', '--key', 'APP']);
    await s.ok(['add', 'Store the sign-in tokens']);
    const shown = await s.ok(['review', 'APP-1']);
    expect(shown).toContain('Nothing handed in yet.');
    expect(shown).not.toContain('clara approve');
  });
});

describe('clara approve', { timeout: 120_000 }, () => {
  it('pushes the branch and opens a pull request with gh, its body made from the ticket', async () => {
    const h = await handedIn('pr');
    const approved = await h.clara(['approve', 'APP-1', 'Small and clear']);
    expect(approved.code, approved.err).toBe(0);
    expect(approved.out).toContain('Approved APP-1');
    expect(approved.out).toContain(
      `Opened a pull request for ${h.branch}: https://github.com/acme/app/pull/7`,
    );
    const ticket = await h.ticket();
    expect(ticket).toMatchObject({ status: 'done', pr: 'https://github.com/acme/app/pull/7' });

    // The branch is on the remote, and gh was asked for the pull request from it into main.
    expect(h.s.git('ls-remote', 'origin', h.branch)).toContain(`refs/heads/${h.branch}`);
    const create = h.ghCalls().find((call) => call.args[0] === 'pr');
    expect(create?.args).toEqual(
      expect.arrayContaining(['create', '--base', 'main', '--head', h.branch]),
    );
    expect(create?.body).toContain('**Ticket:** APP-1 · Store the sign-in tokens');
    expect(create?.body).toContain('All 1 passed on');
    expect(create?.body).not.toMatch(/@octocat|fixes #12/);

    // Approving again has nothing left to land.
    const again = await h.clara(['approve', 'APP-1']);
    expect(again.code).toBe(3);
    expect(again.err).toContain('APP-1 is approved already, and has nothing left to land');
  });

  it('merges the branch into main here, then tidies the worktree and the branch away', async () => {
    const h = await handedIn('merge', false);
    expect(existsSync(h.tree)).toBe(true);
    const approved = await h.clara(['approve', 'APP-1', '--json']);
    expect(approved.code, approved.err).toBe(0);
    const value = JSON.parse(approved.out);
    expect(value.ticket.status).toBe('done');
    expect(value.landed).toMatchObject({
      how: 'merge',
      branch: h.branch,
      base: 'main',
      deleted: true,
    });
    expect(h.s.git('rev-parse', 'HEAD').trim()).toBe(value.landed.commit);
    expect(h.s.git('log', '-1', '--format=%s').trim()).toBe(
      'Merge APP-1: Store the sign-in tokens',
    );
    expect(existsSync(join(h.s.dir, 'work', 'APP-1.txt'))).toBe(true);
    expect(existsSync(h.tree)).toBe(false);
    expect(hasBranch(h.s, h.branch)).toBe(false);
    expect(h.ghCalls()).toEqual([]);
  });

  it('refuses before approving when the work cannot land, and leaves the ticket in review', async () => {
    const h = await handedIn('merge', false);
    h.s.git('switch', '-q', '-c', 'elsewhere');
    const refused = await h.clara(['approve', 'APP-1']);
    expect(refused.code).toBe(3);
    expect(refused.err).toContain('git switch main');
    expect((await h.ticket()).status).toBe('in_review');

    // On main again, it lands.
    h.s.git('switch', '-q', 'main');
    expect((await h.clara(['approve', 'APP-1'])).code).toBe(0);
    expect((await h.ticket()).status).toBe('done');
  });

  it('keeps the approval when landing fails part way, and lands it when approved again', async () => {
    const h = await handedIn('pr');
    const failed = await h.clara(['approve', 'APP-1'], { FAKE_GH_MODE: 'fail' });
    expect(failed.code).toBe(1);
    expect(failed.out).toContain('Approved APP-1');
    expect(failed.err).toContain('gh could not open the pull request');
    expect(failed.err).toContain('clara approve APP-1');
    expect((await h.ticket()).status).toBe('done');

    const landed = await h.clara(['approve', 'APP-1']);
    expect(landed.code, landed.err).toBe(0);
    expect(landed.out).toContain('Opened a pull request');
    expect((await h.ticket()).pr).toBe('https://github.com/acme/app/pull/7');
  });

  it('lands nothing, and says nothing of it, when the board asks for nothing', async () => {
    const h = await handedIn('none');
    const approved = await h.clara(['approve', 'APP-1']);
    expect(approved.code, approved.err).toBe(0);
    expect(approved.out).not.toContain('land');
    expect(hasBranch(h.s, h.branch)).toBe(true);
    expect(h.ghCalls()).toEqual([]);
  });
});

describe('clara reject', { timeout: 120_000 }, () => {
  it('asks before deleting the run’s worktree and branch, and needs --yes without a terminal', async () => {
    const h = await handedIn('pr');
    const refused = await h.clara(['reject', 'APP-1', 'Not this way']);
    expect(refused.code).toBe(3);
    expect(refused.err).toContain(`Rejecting APP-1 deletes the branch ${h.branch}`);
    expect(refused.err).toContain('--yes');
    expect((await h.ticket()).status).toBe('in_review');

    h.s.answers.push('n');
    const declined = await h.clara(['reject', 'APP-1', 'Not this way'], {}, true);
    expect(declined.code).toBe(3);
    expect(h.s.asked).toEqual([
      `Rejecting APP-1 deletes the branch ${h.branch}, with its commits and the worktree ${h.tree}. Go ahead? [y/N] `,
    ]);
    expect(hasBranch(h.s, h.branch)).toBe(true);

    h.s.answers.push('y');
    const rejected = await h.clara(['reject', 'APP-1', 'Not this way'], { NO_COLOR: '1' }, true);
    expect(rejected.code, rejected.err).toBe(0);
    expect(rejected.out).toContain('Rejected APP-1');
    expect(rejected.out).toContain(`Discarded its worktree and the branch ${h.branch}.`);
    expect(await h.ticket()).toMatchObject({ status: 'todo' });
    expect((await h.ticket()).assignee).toBeUndefined();
    expect(existsSync(h.tree)).toBe(false);
    expect(hasBranch(h.s, h.branch)).toBe(false);
  });

  it('keeps both with --keep, and discards both with --yes', async () => {
    const kept = await handedIn('pr');
    const keep = await kept.clara(['reject', 'APP-1', 'Later', '--keep']);
    expect(keep.code, keep.err).toBe(0);
    expect(keep.out).toContain(`Kept the branch ${kept.branch}.`);
    expect(hasBranch(kept.s, kept.branch)).toBe(true);

    const gone = await handedIn('pr');
    const yes = await gone.clara(['reject', 'APP-1', 'Not this way', '--yes', '--json']);
    expect(yes.code, yes.err).toBe(0);
    expect(JSON.parse(yes.out).discarded).toEqual({ worktree: gone.tree, branch: gone.branch });
    expect(hasBranch(gone.s, gone.branch)).toBe(false);
  });
});
