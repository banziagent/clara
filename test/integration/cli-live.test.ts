/**
 * The live views (D4), run as a person runs them: `clara board --watch` sees another command
 * change the board and draws it again, in a pipe, as JSON and on a terminal; `clara top` shows
 * the runs a board has. Every view here ends: through `until`, as Ctrl-C ends it, or through q
 * on a fake terminal, and every wait gives up after a fixed time so a test fails, not hangs.
 */
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { run } from '../../cli/run.js';
import { CODES } from '../../cli/terminal.js';
import { runStore } from '../../library/conductor/runs.js';
import type { RunRecord } from '../../library/model/run.js';
import { diskLocalStore } from '../../library/storage/fs.js';
import { type CliSession, cliSession } from '../helpers/cli.js';

/** Waits for `check` to hold, for at most `ms`. Says whether it held; never throws. */
async function waitFor(check: () => boolean, ms = 10_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return check();
}

async function board(): Promise<CliSession> {
  const s = cliSession();
  await s.ok(['init', '--yes', '--key', 'APP']);
  await s.ok(['add', 'Cache the board between commands', '--status', 'todo']);
  return s;
}

describe('clara board --watch', { timeout: 60_000 }, () => {
  it('prints the board, then a whole new board when another command changes it', async () => {
    const s = await board();
    let added = '';
    const result = await s.clara(['board', '--watch'], {
      until: async (printed) => {
        if (!(await waitFor(() => printed().includes('Read at')))) return;
        added = await s.ok(['add', 'Show who changed a ticket', '--status', 'todo']);
        await waitFor(() => printed().includes('Changed at'));
      },
    });
    expect(result.code).toBe(0);
    expect(added).toContain('APP-2');
    // A frame ends at its status line; a blank line comes before the next.
    const frames = result.out.split(/(?<=Ctrl-C stops\n)\n/);
    expect(frames.length).toBeGreaterThanOrEqual(2);
    const [first, last] = [frames[0] as string, frames.at(-1) as string];
    expect(first).toContain('todo (1)');
    expect(first).not.toContain('APP-2');
    expect(first).toContain('Read at 09:00:');
    expect(first).toContain('1 ticket · Ctrl-C stops');
    expect(last).toContain('todo (2)');
    expect(last).toContain('Show who changed a ticket');
    expect(last).toContain('Changed at');
    expect(result.out).not.toContain('\u001b');
  });

  it('prints one JSON object a line, a new one on each change', async () => {
    const s = await board();
    const result = await s.clara(['board', '--watch', '--json'], {
      until: async (printed) => {
        if (!(await waitFor(() => printed().includes('\n')))) return;
        await s.ok(['add', 'Show who changed a ticket', '--status', 'todo']);
        await waitFor(() => printed().trim().split('\n').length >= 2);
      },
    });
    expect(result.code).toBe(0);
    const lines = result.out
      .trim()
      .split('\n')
      .map(
        (line) => JSON.parse(line) as { at: string; columns: { status: string; count: number }[] },
      );
    expect(lines.length).toBeGreaterThanOrEqual(2);
    const todo = (line: (typeof lines)[number]) =>
      line.columns.find((column) => column.status === 'todo')?.count;
    expect(todo(lines[0] as (typeof lines)[number])).toBe(1);
    expect(todo(lines.at(-1) as (typeof lines)[number])).toBe(2);
    expect(Number.isNaN(Date.parse((lines[0] as (typeof lines)[number]).at))).toBe(false);
  });

  it('draws over the whole terminal, and puts it back when q is pressed', async () => {
    const s = await board();
    const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 50, rows: 30 });
    const raw: boolean[] = [];
    const stdin = Object.assign(new PassThrough(), {
      isTTY: true,
      setRawMode(on: boolean) {
        raw.push(on);
        return stdin;
      },
    });
    let drawn = '';
    stdout.on('data', (chunk: Buffer) => {
      drawn += chunk.toString();
      if (drawn.includes('q quits')) stdin.write('q');
    });
    let printed = '';
    const code = await run(['board', '--watch'], {
      stdout: (text) => {
        printed += text;
      },
      stderr: (text) => {
        printed += text;
      },
      env: { CLARA_HOME: process.env.CLARA_HOME, PATH: process.env.PATH },
      cwd: s.dir,
      isTTY: true,
      columns: 50,
      clock: s.clock,
      gitName: () => 'Ada Lovelace',
      loginName: () => 'ada',
      streams: () => ({ stdin, stdout, interactive: true }),
      // Ctrl-C from outside would end it too; here only q does, within the test's time.
      until: () => new Promise(() => {}),
    });
    expect(code).toBe(0);
    expect(printed).toBe('');
    expect(drawn.startsWith(`${CODES.enter}${CODES.hideCursor}`)).toBe(true);
    expect(drawn).toContain('Cache the board between commands');
    expect(drawn.endsWith(`${CODES.showCursor}${CODES.leave}`)).toBe(true);
    expect(raw).toEqual([true, false]);
  });

  it('refuses --watch with --at, which shows a board that does not change', async () => {
    const s = await board();
    const result = await s.clara(['board', '--watch', '--at', '2026-11-16']);
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('--watch follows the board as it is now');
  });
});

function record(id: string, ticket: string, change: Partial<RunRecord> = {}): RunRecord {
  return {
    v: 1,
    id,
    purpose: 'work',
    ticket,
    agent: 'claude',
    adapter: 'claude',
    model: null,
    permissions: 'guarded',
    by: 'ada',
    branch: `clara/${ticket}`,
    base: 'main',
    worktree: `/home/dev/.clara-pm/worktrees/app/${ticket}`,
    session: null,
    state: 'finished',
    outcome: 'review',
    reason: 'The work passed its checks.',
    started: '2026-11-16T08:00:00Z',
    ended: '2026-11-16T08:20:00Z',
    host: 'laptop',
    conductor_pid: 4242,
    agent_pid: null,
    attempts: [],
    usage: { cost_usd: 1.25, input_tokens: 1200, output_tokens: 800, turns: 9 },
    session_cost_usd: 1.25,
    limits: { max_minutes: 45, max_turns: 60, max_budget_usd: 5 },
    events: 0,
    ...change,
  };
}

describe('clara top', { timeout: 60_000 }, () => {
  it('shows the run going, what it did last, what is ready next and what ended', async () => {
    const s = await board();
    await s.ok(['add', 'Show who changed a ticket', '--status', 'todo']);
    await s.ok(['add', 'Sign in with email', '--status', 'todo']);
    const store = runStore(diskLocalStore(join(s.dir, '.clara')));
    const going = '01J9ZK3V0QF3M7S9W2X4Y6Z8B0';
    await store.save(
      record(going, 'APP-2', {
        state: 'running',
        outcome: null,
        reason: null,
        ended: null,
        started: '2026-11-16T08:55:00Z',
        usage: { cost_usd: 0.5, input_tokens: 300, output_tokens: 100, turns: 2 },
      }),
    );
    await store.addEvent(
      going,
      1,
      { type: 'tool', name: 'Edit', summary: 'Edit: library/cache.ts' },
      new Date('2026-11-16T08:59:00Z'),
    );
    await store.save(record('01J9ZK3V0QF3M7S9W2X4Y6Z8A0', 'APP-3'));

    const result = await s.clara(['top'], {
      until: async (printed) => {
        await waitFor(() => printed().includes('Read at'));
      },
    });
    expect(result.code).toBe(0);
    const out = result.out;
    expect(out).toContain('Agent runs on this machine · $1.25 spent in the last 24 hours');
    expect(out).toContain('Going (1)');
    expect(out).toMatch(
      /APP-2 {2}running {2}agent:claude {2}\d+ min {2}\$0\.50 {2}2 turns {2}.*ago Edit: library\/cache\.ts/,
    );
    expect(out).toContain('Ready for an agent (2) · clara work starts these');
    expect(out).toMatch(/APP-1 {2}p\d {2}Cache the board between commands/);
    expect(out).toContain('Ended in the last 24 hours (1)');
    expect(out).toMatch(/APP-3 {2}handed in {2}agent:claude {2}20 min {2}\$1\.25 {2}9 turns/);
    expect(out).toContain('Ctrl-C stops');
  });

  it('prints the runs as JSON, a line for each change', async () => {
    const s = await board();
    await runStore(diskLocalStore(join(s.dir, '.clara'))).save(
      record('01J9ZK3V0QF3M7S9W2X4Y6Z8A0', 'APP-1'),
    );
    const result = await s.clara(['top', '--json'], {
      until: async (printed) => {
        await waitFor(() => printed().includes('\n'));
      },
    });
    expect(result.code).toBe(0);
    const first = JSON.parse(result.out.trim().split('\n')[0] as string) as {
      going: unknown[];
      ready: unknown[];
      ended: RunRecord[];
      day: { spent: number };
    };
    expect(first.going).toEqual([]);
    expect(first.ended.map((each) => each.ticket)).toEqual(['APP-1']);
    expect(first.day.spent).toBe(1.25);
  });

  it('fails as any command does on a folder with no board', async () => {
    const s = cliSession();
    const result = await s.clara(['top'], { until: async () => {} });
    expect(result.code).not.toBe(0);
    expect(result.err).not.toBe('');
  });
});
