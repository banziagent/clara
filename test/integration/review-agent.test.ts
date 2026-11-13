/**
 * The second opinion (D9, D-106): once a run hands a ticket in, the board's reviewer agent reads
 * the change in a read-only run and gives its verdict through `clara_review`. The fake agent of
 * E1 plays both the author and the reviewer, behind the real Claude Code adapter and a real
 * `clara mcp`; `FAKE_REVIEW_MODE` says how the review goes.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentAdapter } from '../../library/conductor/adapter.js';
import type { DispatchOptions } from '../../library/conductor/dispatch.js';
import { runStore } from '../../library/conductor/runs.js';
import { trustStore } from '../../library/conductor/trust.js';
import type { Session } from '../../library/ops/engine.js';
import { fakeClaude } from '../helpers/agents.js';
import { AGENT, BY, endsOnce, git, type Repo, repo } from '../helpers/dispatch.js';
import { replaceFile } from '../helpers/tmp.js';

const REVIEWER = 'agent:critic';

/** A board whose reviewer is agent:critic, the fake agent under another name. */
async function reviewed(
  mode: 'agent' | 'human' | 'gates',
  conductor: Record<string, unknown> = {},
): Promise<Repo> {
  const r = await repo({
    config: {
      routing: [{ agent: 'claude' }],
      review: { mode, reviewer: 'critic' },
      ...(Object.keys(conductor).length > 0 && { conductor }),
    },
  });
  mkdirSync(join(r.root, '.clara', 'agents'), { recursive: true });
  writeFileSync(
    join(r.root, '.clara', 'agents', 'critic.md'),
    '---\nname: critic\nadapter: claude-code\n---\n\nRead every line of the change.\n',
  );
  return r;
}

/** Dispatch options with the reviewer in `review` mode. */
function reviewing(r: Repo, review: string): Partial<DispatchOptions> {
  return {
    env: {
      ...process.env,
      FAKE_AGENT_MODE: 'succeed',
      FAKE_AGENT_LOG: r.log,
      FAKE_REVIEW_MODE: review,
    },
  };
}

describe('the reviewer agent', { timeout: 120_000 }, () => {
  it('reads the change in a read-only run, and its approval makes the ticket done', async () => {
    const r = await reviewed('agent');
    const result = await r.dispatched('succeed', reviewing(r, 'approve'));
    expect(result.run.outcome).toBe('review');
    const review = result.review;
    if (review === undefined || !('run' in review)) throw new Error('expected a review run');
    expect(review.run).toMatchObject({
      purpose: 'review',
      agent: 'critic',
      permissions: 'read-only',
      state: 'finished',
      outcome: 'approved',
      reason: null,
      branch: result.run.branch,
      ticket: 'APP-1',
    });
    expect(review.run.session).not.toBe(result.run.session);
    expect(review.run.attempts[0]?.commit).toBe(result.run.attempts[0]?.commit);
    expect(review.ticket.status).toBe('done');
    expect(result.ticket.status).toBe('done');
    expect((await r.ticket()).status).toBe('done');

    // It ran read-only, as the reviewer, with the change and the rules in front of it.
    const [, call] = r.calls();
    expect(call?.argv).toEqual(expect.arrayContaining(['--permission-mode', 'dontAsk']));
    expect(call?.argv).not.toContain('--permission-prompt-tool');
    expect(call?.prompt).toContain('Review the work agent:claude handed in on APP-1.');
    expect(call?.prompt).toContain('git diff main...clara/APP-1-store-the-sign-in-tokens');
    expect(call?.prompt).toMatch(/passed: test/);
    expect(call?.instructions).toContain('# Working agreement');
    expect(call?.instructions).toContain('Give one verdict with `clara_review`');
    expect(call?.instructions).toContain('Read every line of the change.');
    // It read and changed nothing: the branch is where the author left it.
    expect(git(result.run.worktree, 'rev-parse', 'HEAD')).toBe(result.run.attempts[0]?.commit);

    // The board tells it in order: the work, then the review, each run with one end.
    const story = (await r.events())
      .filter((event) => event.ticket === 'APP-1')
      .map((event) => `${event.kind} ${event.actor}`);
    expect(story.slice(-5)).toEqual([
      `completed ${AGENT}`,
      `run_finished ${BY}`,
      `run_started ${BY}`,
      `approved ${REVIEWER}`,
      `run_finished ${BY}`,
    ]);
    const starts = await r.events('run_started');
    expect(starts[1]?.data).toMatchObject({ run: review.run.id, purpose: 'review' });
    await endsOnce(r, result.run);
    await endsOnce(r, review.run);
    expect(r.notices.map((notice) => notice.type)).toContain('review');
  });

  it('reads the diff against origin’s base in a clone with no local base branch', async () => {
    const r = await reviewed('agent');
    r.s.git('checkout', '-q', '-b', 'elsewhere');
    r.s.git('update-ref', 'refs/remotes/origin/main', 'main');
    r.s.git('branch', '-q', '-D', 'main');
    const result = await r.dispatched('succeed', reviewing(r, 'approve'));
    expect(result.run.outcome).toBe('review');
    const [, call] = r.calls();
    expect(call?.prompt).toContain('git diff origin/main...clara/APP-1-store-the-sign-in-tokens');
    expect(call?.prompt).toContain('work/APP-1.txt');
    expect((await r.ticket()).status).toBe('done');
  });

  it('sends the work back, and the author carries on its own session with the note', async () => {
    const r = await reviewed('agent');
    const first = await r.dispatched('succeed', reviewing(r, 'changes'));
    const review = first.review;
    if (review === undefined || !('run' in review)) throw new Error('expected a review run');
    expect(review.run.outcome).toBe('changes');
    expect(review.ticket).toMatchObject({ status: 'in_progress', assignee: AGENT });
    const [asked] = await r.events('changes_requested');
    expect(asked?.actor).toBe(REVIEWER);
    expect(asked?.data).toMatchObject({ note: 'Handle the empty input too, and test it.' });

    // The next dispatch resumes the author's session with the reviewer's note, and the
    // reviewer, asked again, approves.
    const second = await r.dispatched('succeed', reviewing(r, 'approve'));
    expect(second.run).toMatchObject({ agent: 'claude', outcome: 'review' });
    expect(second.run.attempts[0]?.why).toBe('changes');
    expect(second.run.session).toBe(first.run.session);
    const calls = r.calls();
    expect(calls[2]?.argv).toEqual(expect.arrayContaining(['--resume', first.run.session]));
    expect(calls[2]?.prompt).toContain('Handle the empty input too, and test it.');
    expect(second.review).toMatchObject({ run: { outcome: 'approved' } });
    expect((await r.ticket()).status).toBe('done');
  });

  it('in human mode leaves its opinion as a comment, and a person approves', async () => {
    const r = await reviewed('human');
    const result = await r.dispatched('succeed', reviewing(r, 'note'));
    expect(result.review).toMatchObject({
      run: { outcome: 'commented', reason: null },
      ticket: { status: 'in_review' },
    });
    const [comment] = await r.events('commented');
    expect(comment?.actor).toBe(REVIEWER);
    expect(String(comment?.data?.text)).toContain('The empty input is not tested');
    // Its rules said a person approves here.
    expect(r.calls()[1]?.instructions).toContain('A person approves on this board.');
  });

  it('can change nothing: its writes and commits are refused, and the branch stays put', async () => {
    const r = await reviewed('human');
    const result = await r.dispatched('succeed', reviewing(r, 'meddle'));
    const review = result.review;
    if (review === undefined || !('run' in review)) throw new Error('expected a review run');
    expect(review.run.outcome).toBe('commented');
    const store = runStore(r.session.local as NonNullable<Session['local']>);
    const denied = (await store.events(review.run.id))
      .map((line) => line.event)
      .filter((event) => event.type === 'permission_denied');
    expect(denied.map((event) => ('tool' in event ? event.tool : ''))).toEqual(['Write', 'Bash']);
    expect(git(result.run.worktree, 'status', '--porcelain')).toBe('');
    expect(git(result.run.worktree, 'rev-parse', 'HEAD')).toBe(result.run.attempts[0]?.commit);
    expect(git(result.run.worktree, 'log', '-1', '--format=%s')).toBe('APP-1: done in call 1');
  });

  it('leaves the ticket in review for a person when the reviewer crashes', async () => {
    const r = await reviewed('agent');
    const result = await r.dispatched('succeed', reviewing(r, 'crash'));
    const review = result.review;
    if (review === undefined || !('run' in review)) throw new Error('expected a review run');
    expect(review.run.outcome).toBe('crashed');
    expect(review.run.reason).toContain('agent:critic ended without a verdict (exit code 1).');
    expect(review.run.reason).toContain('APP-1 waits for a person.');
    expect((await r.ticket()).status).toBe('in_review');
    await endsOnce(r, review.run);
  });

  it('sends the work back at most conductor.max_attempts times, then a person reviews it', async () => {
    const r = await reviewed('agent', { max_attempts: 1 });
    const first = await r.dispatched('succeed', reviewing(r, 'changes'));
    expect(first.review).toMatchObject({ run: { outcome: 'changes' } });
    const second = await r.dispatched('succeed', reviewing(r, 'changes'));
    expect(second.review).toEqual({
      skipped:
        'agent:critic has sent APP-1 back once, the most conductor.max_attempts allows, so a person reviews it now.',
    });
    expect(second.ticket.status).toBe('in_review');
    expect(r.notices).toContainEqual({
      type: 'review_skipped',
      reason: expect.stringContaining('a person reviews it now'),
    });
    // Two work runs and one review: the third call never happened.
    expect(r.calls()).toHaveLength(3);
  });

  it('never reviews its own work', async () => {
    const r = await repo({
      config: { routing: [{ agent: 'claude' }], review: { mode: 'agent', reviewer: 'claude' } },
    });
    const result = await r.dispatched('succeed');
    expect(result.review).toEqual({
      skipped: 'agent:claude did the work on APP-1, so it cannot review it. A person reviews it.',
    });
    expect(result.ticket.status).toBe('in_review');
    expect(r.calls()).toHaveLength(1);
  });

  it('is not asked when the board names no reviewer, or the checks approve', async () => {
    const plain = await repo({ config: { routing: [{ agent: 'claude' }] } });
    const none = await plain.dispatched('succeed');
    expect(none.review).toBeUndefined();
    expect(none.ticket.status).toBe('in_review');

    const gates = await reviewed('gates');
    const passed = await gates.dispatched('succeed', reviewing(gates, 'approve'));
    expect(passed.review).toBeUndefined();
    expect(passed.ticket.status).toBe('done');
    expect(gates.calls()).toHaveLength(1);
  });
  it('starts no reviewer while a file of the worktree it would load by itself is untrusted', async () => {
    const r = await reviewed('agent');
    // The fake agent's adapter, as if it loaded the work it writes by itself: the work run
    // writes work/APP-1.txt, which the reviewer would then load from the worktree.
    const loads: AgentAdapter = { ...fakeClaude(), projectFiles: ['work/'] };
    const result = await r.dispatched('succeed', {
      ...reviewing(r, 'approve'),
      adapters: [loads],
    });
    expect(result.run.outcome).toBe('review');
    expect(result.review).toEqual({
      skipped:
        'Claude Code would load work/APP-1.txt from the worktree of APP-1 by itself, and what it holds now has not been trusted on this machine, so agent:critic was not started. A person reviews APP-1.',
    });
    expect(result.ticket.status).toBe('in_review');
    expect(r.calls()).toHaveLength(1);
  });

  it('starts no reviewer in a worktree whose git files were changed after the run', async () => {
    const r = await reviewed('agent');
    // Something the agent left going points .git at a git folder of its own once the run ends.
    let planted = '';
    const result = await r.dispatched('succeed', {
      ...reviewing(r, 'approve'),
      onNotice(notice) {
        r.notices.push(notice);
        if (notice.type === 'finished' && notice.run.purpose === 'work') {
          planted = join(notice.run.worktree, '.cache', 'g');
          mkdirSync(planted, { recursive: true });
          replaceFile(join(notice.run.worktree, '.git'), `gitdir: ${planted}\n`);
        }
      },
    });
    expect(result.run.outcome).toBe('review');
    expect(result.review).toEqual({
      skipped: expect.stringMatching(
        /^The git files of APP-1's worktree are not as git made them, so agent:critic was not started there\. A person reviews it\. .*\.git names .*\.cache[\\/]g, /,
      ),
    });
    expect(planted).not.toBe('');
    expect(result.ticket.status).toBe('in_review');
    expect(r.calls()).toHaveLength(1);
  });

  it("starts no reviewer once the board's commands are no longer trusted", async () => {
    const r = await reviewed('agent');
    // The person takes the trust back while the work runs.
    const result = await r.dispatched('succeed', {
      ...reviewing(r, 'approve'),
      onNotice(notice) {
        r.notices.push(notice);
        if (notice.type === 'finished' && notice.run.purpose === 'work') {
          trustStore(r.home).revoke(r.root);
        }
      },
    });
    expect(result.review).toEqual({
      skipped:
        'The commands in this board have not been trusted on this machine, so agent:critic was not started. A person reviews APP-1.',
    });
    expect(result.ticket.status).toBe('in_review');
    expect(r.calls()).toHaveLength(1);
  });
});
