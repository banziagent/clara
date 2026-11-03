/**
 * A `custom` agent end to end (D-108): a command from the board's own profile, trusted like
 * the checks, started without a shell in its own worktree, and read by its commits and its
 * exit code. The command is `test/fixtures/custom-agent.mjs`, which prints plain text.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { customAdapter } from '../../library/conductor/adapters/custom.js';
import type { DispatchOptions } from '../../library/conductor/dispatch.js';
import { secondOpinion } from '../../library/conductor/review.js';
import { BY, endsOnce, git, type Repo, repo } from '../helpers/dispatch.js';

const AGENT = 'agent:aider';
const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'custom-agent.mjs');

type Mode = 'succeed' | 'fix' | 'question' | 'crash' | 'idle' | 'dirty';

interface Call {
  call: number;
  args: string[];
  stdin: string;
  prompt: string;
  actor: string | null;
  run: string | null;
}

/** A board whose agent `aider` is the fixture, started by `template` (`{fixture}` is its path). */
async function board(template = '{node} {fixture} --message {prompt}', trusted = true) {
  const r = await repo({ config: { routing: [{ agent: 'aider' }] } });
  const command = template
    .replace('{node}', JSON.stringify(process.execPath))
    .replace('{fixture}', JSON.stringify(FIXTURE));
  mkdirSync(join(r.root, '.clara', 'agents'), { recursive: true });
  writeFileSync(
    join(r.root, '.clara', 'agents', 'aider.md'),
    `---\nname: aider\nadapter: custom\npermissions: auto\ncommand: ${JSON.stringify(command)}\n---\n\nKeep changes small.\n`,
  );
  if (trusted) await r.trust();
  return r;
}

function options(r: Repo, mode: Mode): Partial<DispatchOptions> {
  return {
    adapters: [customAdapter()],
    env: {
      ...process.env,
      CUSTOM_AGENT_MODE: mode,
      CUSTOM_AGENT_LOG: join(r.home, 'custom.jsonl'),
    },
  };
}

function calls(r: Repo): Call[] {
  const file = join(r.home, 'custom.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Call);
}

describe('a custom agent', { timeout: 120_000 }, () => {
  it('takes a ticket to review from its commits and a clean exit', async () => {
    const r = await board();
    const run = await r.start('succeed', options(r, 'succeed'));
    expect(run).toMatchObject({
      outcome: 'review',
      reason: null,
      agent: 'aider',
      adapter: 'custom',
      by: BY,
      // It reports no session and no spend.
      session_cost_usd: 0,
      usage: { cost_usd: 0 },
    });
    expect(run.attempts).toHaveLength(1);
    expect(run.attempts[0]).toMatchObject({ exit_code: 0 });
    expect(run.attempts[0]?.gates).toMatchObject([{ name: 'test', passed: true }]);
    expect(git(run.worktree, 'log', '-1', '--format=%s')).toBe('APP-1: the work');

    const ticket = await r.ticket();
    expect(ticket).toMatchObject({ status: 'in_review', assignee: AGENT });
    // Having said nothing of its own, it hands in with what Clara saw.
    const [completed] = await r.events('completed');
    expect(completed?.data).toMatchObject({
      summary: `${AGENT} committed its work on ${run.branch}, and every check passed.`,
    });
    expect(completed?.actor).toBe(AGENT);
    await endsOnce(r, run);

    // One argument held the rules, its profile and the ticket; it was told it has no tools.
    const [call] = calls(r);
    expect(call?.args).toHaveLength(2);
    expect(call?.args[0]).toBe('--message');
    expect(call?.stdin).toBe('');
    expect(call?.prompt).toMatch(/^# Working agreement/);
    expect(call?.prompt).toContain('This run has no Clara tools');
    expect(call?.prompt).not.toContain('clara_checkpoint');
    expect(call?.prompt).toContain('Keep changes small.');
    expect(call?.prompt).toContain('Work on APP-1.');
    expect(call?.prompt).toContain('Store the sign-in tokens');
    expect(call).toMatchObject({ actor: AGENT, run: run.id });

    // What it printed is kept as text, without its colours.
    const lines = r.notices.flatMap((notice) =>
      notice.type === 'agent' && notice.event.type === 'text' ? [notice.event.text] : [],
    );
    expect(lines).toEqual(['Wrote work/APP-1.txt', 'Committed it as "APP-1: the work".']);
  });

  it('reads its prompt from a file or stdin when the template asks for no argument', async () => {
    const fromFile = await board('{node} {fixture} --file {prompt_file}');
    expect((await fromFile.start('succeed', options(fromFile, 'succeed'))).outcome).toBe('review');
    expect(calls(fromFile)[0]?.prompt).toContain('Work on APP-1.');

    const fromStdin = await board('{node} {fixture}');
    expect((await fromStdin.start('succeed', options(fromStdin, 'succeed'))).outcome).toBe(
      'review',
    );
    expect(calls(fromStdin)[0]?.stdin).toContain('Work on APP-1.');
  });

  it('starts again with the whole ticket and what failed when the checks fail', async () => {
    const r = await board();
    const run = await r.start('succeed', options(r, 'fix'));
    expect(run.outcome).toBe('review');
    expect(run.attempts.map((attempt) => attempt.why)).toEqual(['start', 'checks']);
    const [, second] = calls(r);
    expect(second?.prompt).toContain('Carry on with APP-1');
    expect(second?.prompt).toContain('The checks failed on your last commit');
    expect(second?.prompt).toContain('is broken');
  });

  it('asks to commit what it left, giving the ticket again', async () => {
    const r = await board();
    const run = await r.start('succeed', options(r, 'dirty'));
    // It never commits, so it is blocked with what it left after the last attempt.
    expect(run.outcome).toBe('blocked');
    expect(run.reason).toContain('did not commit');
    const [, second] = calls(r);
    expect(second?.prompt).toContain('Carry on with APP-1');
    expect(second?.prompt).toContain('is not committed: work/APP-1.txt');
  });

  it('blocks the ticket with its last lines when it exits with a question', async () => {
    const r = await board();
    const run = await r.start('succeed', options(r, 'question'));
    expect(run.outcome).toBe('failed');
    expect(run.attempts[0]?.exit_code).toBe(3);
    expect(run.reason).toContain('Exit code 3.');
    expect(run.reason).toContain('Who gets the extra cent when a bill does not split evenly?');
    const ticket = await r.ticket();
    expect(ticket.status).toBe('blocked');
    expect(ticket.blocked_reason).toContain('Who gets the extra cent');
    await endsOnce(r, run);
  });

  it('keeps what it printed to stderr when it crashes', async () => {
    const r = await board();
    const run = await r.start('succeed', options(r, 'crash'));
    expect(run.outcome).toBe('failed');
    expect(run.reason).toContain('Exit code 1. Its errors: TypeError: crashed on purpose');
    expect((await r.ticket()).status).toBe('blocked');
  });

  it('fails a run that committed nothing', async () => {
    const r = await board();
    const run = await r.start('succeed', options(r, 'idle'));
    expect(run.outcome).toBe('failed');
    expect(run.reason).toContain('without committing anything');
  });

  it('runs nothing until its command is trusted, and asks again when it changes', async () => {
    const r = await board(undefined, false);
    expect(await r.refusal('succeed', options(r, 'succeed'))).toBe('NOT_TRUSTED');
    expect(calls(r)).toEqual([]);

    await r.trust();
    const profile = join(r.root, '.clara', 'agents', 'aider.md');
    writeFileSync(
      profile,
      readFileSync(profile, 'utf8').replace('--message {prompt}', '--message {prompt} --yes'),
    );
    expect(await r.refusal('succeed', options(r, 'succeed'))).toBe('NOT_TRUSTED');
    expect(calls(r)).toEqual([]);
    expect(await r.runs()).toEqual([]);
  });

  it('refuses a profile whose command cannot run, before claiming anything', async () => {
    const r = await board('{node} {fixture} --message {promt}');
    expect(await r.refusal('succeed', options(r, 'succeed'))).toBe('INVALID_INPUT');
    expect(calls(r)).toEqual([]);
    expect((await r.ticket()).status).toBe('todo');
    expect(await r.events('run_started')).toEqual([]);
  });

  it('never reviews, since it cannot be held to read-only', async () => {
    const r = await board();
    await r.start('succeed', options(r, 'succeed'));
    await r.s.ok(['config', 'review.reviewer', 'aider']);
    const before = calls(r).length;
    const review = await secondOpinion({
      root: r.root,
      home: r.home,
      session: r.session,
      env: options(r, 'succeed').env as Record<string, string>,
      adapters: [customAdapter()],
      mcp: () => ({ command: 'node', args: [], env: {} }),
      by: BY,
      ticket: 'APP-1',
      // Another agent did the work, so only the reviewer's adapter stands in the way.
      author: 'claude',
    });
    expect(review).toEqual({
      skipped: `${AGENT} cannot be held to read-only, so it does not review. A person reviews APP-1.`,
    });
    expect(calls(r)).toHaveLength(before);
  });
});
