/**
 * `clara work` as a person types it (D8, D-104): the fake agent of E1 behind the real Claude
 * Code adapter, reaching the board through `clara mcp` run from source. The loop itself is
 * tested in work.test.ts; these test what the command adds: one line per thing that happens,
 * the plan with --dry-run, trust asked first, Ctrl-C, the exit code and the JSON.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serializeAgent } from '../../library/format/records.js';
import { defaultAgent } from '../../library/model/defaults.js';
import type { FakeAgentMode } from '../helpers/agents.js';
import { type CliOptions, type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const CHECK = `import { readFileSync } from 'node:fs';
const text = readFileSync('work/' + process.env.CLARA_TICKET + '.txt', 'utf8');
if (text.includes('broken')) process.exit(1);
console.log('1 passed');
`;

interface Board {
  s: CliSession;
  clara(
    args: string[],
    modes?: Record<string, FakeAgentMode>,
    options?: CliOptions,
  ): ReturnType<CliSession['clara']>;
  status(id: string): Promise<string>;
}

/**
 * APP-1 and APP-2 can start at once; APP-3 waits on both. The checks approve the work, so the
 * second wave starts without a person.
 */
async function board({ trusted = true, mode = 'gates' } = {}): Promise<Board> {
  const s = cliSession({ git: true });
  writeFileSync(join(s.dir, 'check.mjs'), CHECK);
  s.git('add', 'check.mjs');
  s.git('commit', '-q', '-m', 'the check');
  const home = tempDir('clara-work-cli-');
  const env = { CLARA_HOME: home };
  await s.ok(['init', '--yes', '--key', 'APP'], { env });
  const settings: Record<string, unknown> = {
    routing: [{ agent: 'claude' }],
    checks: [{ name: 'test', run: `"${process.execPath}" check.mjs` }],
    'review.mode': mode,
    'conductor.max_parallel': 2,
    // No origin here, so init chose merge; these runs are about waves, not landing.
    'conductor.on_approve': 'pr',
  };
  for (const [key, value] of Object.entries(settings)) {
    await s.ok(['config', key, JSON.stringify(value)], { env });
  }
  await s.ok(['add', 'Store the sign-in tokens'], { env });
  await s.ok(['add', 'Send the sign-in links'], { env });
  await s.ok(['add', 'Sign in with a link', '--depends-on', 'APP-1,APP-2'], { env });
  // The agent's own limit is the conductor's here, so two run at once.
  mkdirSync(join(s.dir, '.clara', 'agents'), { recursive: true });
  writeFileSync(
    join(s.dir, '.clara', 'agents', 'claude.md'),
    serializeAgent({ ...defaultAgent('claude', 'claude'), max_parallel: 2 }),
  );
  if (trusted) await s.ok(['trust', '--yes'], { env });
  const clara: Board['clara'] = (args, modes = {}, options = {}) =>
    s.clara(args, {
      ...options,
      env: {
        ...env,
        FAKE_AGENT_MODE: 'succeed',
        FAKE_AGENT_MODES: JSON.stringify(modes),
        FAKE_AGENT_LOG: join(home, 'fake-agent.jsonl'),
        ...options.env,
      },
    });
  return {
    s,
    clara,
    async status(id) {
      const shown = await clara(['show', id, '--json']);
      return (JSON.parse(shown.out) as { ticket: { status: string } }).ticket.status;
    },
  };
}

describe('clara work', { timeout: 180_000 }, () => {
  it('prints the plan as waves with --dry-run, and starts nothing', async () => {
    const b = await board({ mode: 'human' });
    const result = await b.clara(['work', '--dry-run']);
    expect(result).toMatchObject({ code: 0, err: '' });
    expect(result.out).toMatch(
      /Wave 1 · 2 can run together\n {2}APP-1 +Store the sign-in tokens +agent:claude/,
    );
    expect(result.out).toMatch(/Wave 2\n {2}APP-3 +Sign in with a link +agent:claude/);
    expect(result.out).toContain('3 tickets in 2 waves, up to 2 runs at once.');
    expect(result.out).toContain(
      'Under review.mode human, a wave starts once the work it waits on is approved.',
    );
    expect(result.out).toContain('This was a dry run: nothing was started.');
    expect(await b.status('APP-1')).toBe('todo');

    const json = await b.clara(['work', '--dry-run', '--json', '--max', '1']);
    const plan = JSON.parse(json.out) as {
      waves: { id: string; agent: string; via: string }[][];
      max_parallel: number;
      review_mode: string;
    };
    expect(plan.waves.map((wave) => wave.map((ticket) => ticket.id))).toEqual([
      ['APP-1', 'APP-2'],
      ['APP-3'],
    ]);
    expect(plan.waves[0]?.[0]).toMatchObject({ agent: 'agent:claude', via: 'rule' });
    expect(plan).toMatchObject({ max_parallel: 1, review_mode: 'human' });
  });

  it('works the board wave by wave, a line per event, and exits 0 when every run handed in', async () => {
    const b = await board();
    const result = await b.clara(['work']);
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
    expect(result.out).toContain('Working the board: up to 2 runs at once.');
    for (const id of ['APP-1', 'APP-2', 'APP-3']) {
      expect(result.out).toContain(`${id} goes to agent:claude (a routing rule chose it)`);
      expect(result.out).toMatch(new RegExp(`${id} ✓ handed in · 1 attempt, `));
    }
    // An experimental adapter says so once, however many runs it starts (B5).
    expect(
      result.out.split("Claude Code's adapter is experimental, not tested against the real CLI.")
        .length,
    ).toBe(2);
    // APP-3 starts only after both of the runs it waits on have ended.
    const out = result.out;
    expect(out.indexOf('APP-3 goes to')).toBeGreaterThan(out.indexOf('APP-1 ✓ handed in'));
    expect(out.indexOf('APP-3 goes to')).toBeGreaterThan(out.indexOf('APP-2 ✓ handed in'));
    expect(result.out).toMatch(/3 runs: 3 handed in\. \$\d+\.\d\d in all\./);
    for (const id of ['APP-1', 'APP-2', 'APP-3']) expect(await b.status(id)).toBe('done');
  });

  it("hands each run's work to the board's reviewer, and counts its verdicts apart", async () => {
    const b = await board({ mode: 'agent' });
    await b.s.ok(['config', 'review.reviewer', '"critic"']);
    writeFileSync(
      join(b.s.dir, '.clara', 'agents', 'critic.md'),
      serializeAgent(defaultAgent('critic', 'claude')),
    );
    const result = await b.clara(['work'], {}, { env: { FAKE_REVIEW_MODE: 'approve' } });
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
    for (const id of ['APP-1', 'APP-2', 'APP-3']) {
      expect(result.out).toContain(`${id} goes to agent:critic for review (read-only)`);
      expect(result.out).toMatch(
        new RegExp(`${id} review by agent:critic ✓ approved · 1 attempt, `),
      );
      expect(await b.status(id)).toBe('done');
    }
    // APP-3 starts once the reviewer approved the two it waits on. The board's log says so: the
    // printed lines need not, since a review run ends a moment after its approval lands.
    const log = JSON.parse((await b.clara(['log', '--json'])).out) as {
      events: { kind: string; ticket?: string }[];
    };
    const story = log.events.reverse().map((event) => `${event.kind} ${event.ticket}`);
    const third = story.indexOf('run_started APP-3');
    for (const id of ['APP-1', 'APP-2']) {
      expect(story).toContain(`approved ${id}`);
      expect(third).toBeGreaterThan(story.indexOf(`approved ${id}`));
    }
    expect(result.out).toMatch(
      /3 runs: 3 handed in\. 3 reviews: 3 approved\. \$\d+\.\d\d in all\./,
    );
  });

  it('carries on work its reviewer sent back, until the reviewer leaves it to a person', async () => {
    const b = await board({ mode: 'agent' });
    await b.s.ok(['config', 'review.reviewer', '"critic"']);
    writeFileSync(
      join(b.s.dir, '.clara', 'agents', 'critic.md'),
      serializeAgent(defaultAgent('critic', 'claude')),
    );
    const result = await b.clara(['work'], {}, { env: { FAKE_REVIEW_MODE: 'changes' } });
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
    // conductor.max_attempts is 2: each ticket is sent back twice, carried on twice, then left
    // in review; APP-3 waits on both.
    for (const id of ['APP-1', 'APP-2']) {
      expect(result.out.split(`${id} review by agent:critic sent back`)).toHaveLength(3);
      expect(result.out).toContain(
        `${id} no second opinion: agent:critic has sent ${id} back 2 times`,
      );
      expect(await b.status(id)).toBe('in_review');
    }
    expect(result.out).not.toContain('APP-3 goes to');
    expect(result.out).toMatch(/6 runs: 6 handed in\. 4 reviews: 4 sent back\. /);
  });

  it('exits 1 when a run ends another way, and says how to carry it on', async () => {
    const b = await board();
    const result = await b.clara(['work', '--once'], { 'APP-2': 'block' });
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/APP-2 blocked: /);
    expect(result.out).toMatch(/2 runs: 1 handed in, 1 blocked\./);
    expect(result.out).toContain('clara answer <id> "<answer>"');
    // --once works only what was ready when it started: APP-3 waits on the blocked APP-2.
    expect(result.out).not.toContain('APP-3 goes to');
    expect(await b.status('APP-3')).toBe('todo');
  });

  it('prints the result as JSON with --json', async () => {
    const b = await board();
    const result = await b.clara(['work', '--json', '--max', '1']);
    expect(result.code).toBe(0);
    const value = JSON.parse(result.out) as {
      runs: { ticket: string; outcome: string }[];
      skipped: unknown[];
      paused: boolean;
      stopped: boolean;
    };
    expect(value.runs.map((run) => [run.ticket, run.outcome])).toEqual([
      ['APP-1', 'review'],
      ['APP-2', 'review'],
      ['APP-3', 'review'],
    ]);
    expect(value).toMatchObject({ skipped: [], paused: false, stopped: false });
  });

  it('says when nothing is ready, and exits 0', async () => {
    const b = await board();
    await b.s.ok(['claim', 'APP-1']);
    await b.s.ok(['claim', 'APP-2']);
    const result = await b.clara(['work']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('Nothing to work: no ticket is ready for an agent.');
  });

  it("makes the routines' tickets due before it looks, and works them", async () => {
    const b = await board();
    await b.s.ok(['claim', 'APP-1']);
    await b.s.ok(['claim', 'APP-2']);
    const routines = [{ name: 'deps-audit', every: 'weekly:mon', title: 'Audit the dependencies' }];
    await b.clara(['config', 'routines', JSON.stringify(routines)]);
    const result = await b.clara(['work', '--once']);
    expect(result.err).toBe('');
    expect(result.out).toContain(
      'APP-4 Audit the dependencies made by the routine deps-audit, due 2026-11-16',
    );
    expect(await b.status('APP-4')).not.toBe('todo');
    const again = await b.clara(['work', '--once']);
    expect(again.out).not.toContain('made by the routine');
    expect(b.s.file('tickets/APP-4.md')).toContain('origin: routine:deps-audit/2026-11-16');
  });

  it('waits under the daily ceiling, and exits 1 for the work it left', async () => {
    const b = await board();
    await b.s.ok(['config', 'conductor.daily_budget_usd', '0']);
    const result = await b.clara(['work']);
    expect(result.code).toBe(1);
    expect(result.out).toContain('New runs wait: agents here spent $0.00 in the last 24 hours');
    expect(result.out).toContain('Work is left that the daily ceiling keeps from starting.');
    expect(await b.status('APP-1')).toBe('todo');
  });

  it('asks a person to trust the commands first, and refuses without a terminal', async () => {
    const b = await board({ trusted: false });
    const refused = await b.clara(['work']);
    expect(refused.code).toBe(3);
    expect(refused.err).toContain('have not been trusted on this machine');
    expect(await b.status('APP-1')).toBe('todo');

    b.s.answers.push('y');
    const started = await b.clara(['work', '--once', '--max', '1'], {}, { tty: true });
    expect(b.s.asked).toEqual(['Trust them and run? [y/N] ']);
    expect(started.code).toBe(0);
    expect(await b.status('APP-1')).toBe('done');
  });

  it('refuses an agent in a run Clara started, and --watch with --once', async () => {
    const b = await board();
    const agent = await b.clara(
      ['work', '--as', 'agent:claude'],
      {},
      { env: { CLARA_RUN: 'run-1' } },
    );
    expect(agent.code).toBe(3);
    expect(agent.err).toContain('a run does not start more agents');
    const both = await b.clara(['work', '--watch', '--once']);
    expect(both.code).toBe(2);
    expect(both.err).toContain('--watch and --once ask for opposite things.');
    const max = await b.clara(['work', '--max', '0']);
    expect(max.code).toBe(2);
  });

  it('stops every run on Ctrl-C', async () => {
    const b = await board();
    const result = await b.clara(
      ['work'],
      { 'APP-1': 'hang', 'APP-2': 'hang' },
      {
        until: async (printed) => {
          while (!(printed().includes('APP-1 goes to') && printed().includes('APP-2 goes to'))) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          await new Promise((resolve) => setTimeout(resolve, 500));
        },
      },
    );
    expect(result.out).toContain('Stopping every run…');
    expect(result.out).toMatch(/APP-1 stopped: /);
    expect(result.out).toMatch(/APP-2 stopped: /);
    expect(result.out).toContain('2 runs: 2 stopped.');
    expect(result.out).toContain('You stopped the loop.');
    expect(result.code).toBe(1);
    expect(await b.status('APP-3')).toBe('todo');
  });
});
