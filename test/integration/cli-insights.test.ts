/**
 * `clara stats`, `retro`, `forecast`, `scorecard` and `board --at` as a person types them, over a
 * board whose work spans days: what they print, what `--json` and `--export` give a script,
 * and how they refuse what they cannot do.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { removeDir } from '../helpers/tmp.js';

const AGENT = ['--as', 'agent:claude'];
const HOUR = 3_600_000;

/**
 * Monday the 16th: three tickets and a sprint. Tuesday: the agent finishes WEB-1 and is
 * approved first time. Wednesday: it hands in WEB-2 and is asked for changes. Thursday
 * morning, now: WEB-2 waits in review again, WEB-3 is untouched.
 */
async function weekBoard(): Promise<CliSession> {
  const s = cliSession({ shared: true });
  await s.ok(['init', '--yes', '--key', 'WEB', '--name', 'Web app']);
  await s.ok(['sprint', 'create', 'Sign-in week', '--start', '2026-11-16', '--end', '2026-11-27']);
  const add = (title: string, points: string) =>
    s.ok(['add', title, '--sprint', 'S1', '--points', points]);
  await add('Send sign-in links by email', '3');
  await add('Expire sign-in links after 15 minutes', '2');
  await add('Rate-limit sign-in attempts per address', '1');
  await s.ok(['sprint', 'start', 'S1']);

  s.clock.advance(24 * HOUR);
  await s.ok(['claim', '1', ...AGENT]);
  s.clock.advance(3 * HOUR);
  await s.ok(['complete', '1', 'Links go out through Postmark', ...AGENT]);
  await s.ok(['approve', '1']);

  s.clock.advance(21 * HOUR);
  await s.ok(['claim', '2', ...AGENT]);
  await s.ok(['edit', '2', '--title', 'Expire sign-in links after 10 minutes']);
  s.clock.advance(2 * HOUR);
  await s.ok(['complete', '2', 'Links expire', ...AGENT]);
  await s.ok(['request-changes', '2', 'Show the expiry in the email']);
  s.clock.advance(18 * HOUR);
  await s.ok(['complete', '2', 'The email says when the link expires', ...AGENT]);
  return s;
}

describe('insights at the command line', () => {
  let s: CliSession;
  beforeAll(async () => {
    s = await weekBoard();
  });
  afterAll(() => removeDir(s.dir));

  it('stats says what was done and how long it took', async () => {
    const out = await s.ok(['stats']);
    expect(out).toContain('Flow over the last 28 days');
    expect(out).toContain('1 ticket done, 3 points');
    expect(out).toContain('Cycle time');
    const report = JSON.parse(await s.ok(['stats', '--days', '7', '--json']));
    expect(report).toMatchObject({ days: 7, done: 1, points_done: 3, wip: 1 });
    expect(report.flow.at(-1)).toMatchObject({ todo: 1, in_review: 1, done: 1 });
    expect(report.cycle_time.count).toBe(1);
  });

  it('retro says what was sent back and how long each status and estimate took', async () => {
    const out = await s.ok(['retro']);
    expect(out).toContain('How the work went over the last 28 days');
    expect(out).toContain('1 ticket done, none sent back.');
    // WEB-1 waited a day in to do and took three hours in progress.
    expect(out).toMatch(/To do +24h +24h +24h +1 ticket/);
    expect(out).toMatch(/In progress +3h +3h +3h +1 ticket/);
    expect(out).toMatch(/3 points +3h +3h +1 ticket/);
    const report = JSON.parse(await s.ok(['retro', '--days', '7', '--json']));
    expect(report).toMatchObject({ days: 7, rework: { done: 1, sent_back: 0 }, sprints: [] });
    expect(report.status_time.in_progress).toEqual({ count: 1, p50: 3, p85: 3, p95: 3 });
  });

  it('forecast gives dates for the active sprint and the chance of its end', async () => {
    const out = await s.ok(['forecast']);
    expect(out).toContain('Forecast for sprint S1, Sign-in week: 2 tickets left');
    expect(out).toMatch(/80% likely +by /);
    expect(out).toContain("Finishing by the sprint's end, Fri 27 Nov:");
    expect(out).toContain('seed 1');
    const once = JSON.parse(await s.ok(['forecast', '--seed', '7', '--json']));
    const twice = JSON.parse(await s.ok(['forecast', '--seed', '7', '--json']));
    expect(twice.forecast).toEqual(once.forecast);
    expect(once).toMatchObject({ sprint: 'S1', left: ['WEB-2', 'WEB-3'] });
    expect(once.forecast).toMatchObject({ remaining: 2, done_in_history: 1, seed: 7 });

    const query = JSON.parse(await s.ok(['forecast', 'points:1', '--json']));
    expect(query).toMatchObject({ query: 'points:1', left: ['WEB-3'] });

    const none = await s.ok(['forecast', '--history-days', '1']);
    expect(none).toContain('No ticket was done in the last 1 day');
    expect(none).toContain('--history-days 90');
  });

  it('scorecard scores the agent, and exports each hand-in as a line of JSON', async () => {
    const out = await s.ok(['scorecard']);
    expect(out).toContain('Agents and models, all time');
    expect(out).toContain('agent:claude');
    expect(out).toContain('own session');
    // WEB-1 was approved when first judged, WEB-2 sent back: one of two first hand-ins.
    expect(out).toMatch(/1 of 3 +50% \(1 of 2\)/);

    const lines = (await s.ok(['scorecard', '--export'])).trim().split('\n');
    const handIns = lines.map((line) => JSON.parse(line));
    expect(handIns.map((handIn) => [handIn.ticket, handIn.attempt, handIn.verdict])).toEqual([
      ['WEB-1', 1, 'approved'],
      ['WEB-2', 1, 'changes_requested'],
      ['WEB-2', 2, undefined],
    ]);
    expect(handIns[0]).toMatchObject({ agent: 'agent:claude', hours: 3, points: 3 });

    const recent = JSON.parse(await s.ok(['scorecard', '--since', '1d', '--json']));
    expect(recent.since).toBe('1d');
    // Now is Thursday 05:00: the two hand-ins of WEB-2 were made in the last day.
    expect(recent.hand_ins).toHaveLength(2);
    const wrong = await s.clara(['scorecard', '--since', 'a week']);
    expect(wrong.code).toBe(2);
    expect(wrong.err).toContain('--since');
  });

  it('board --at shows the board as it stood, named as it was then', async () => {
    const monday = await s.ok(['board', '--at', '2026-11-16']);
    expect(monday).toContain('The board at 2026-11-16 23:59 UTC, replayed from the log');
    expect(monday).toMatch(/todo \(3\)/);
    expect(monday).toContain('Expire sign-in links after 15 minutes');
    expect(monday).not.toContain('agent:claude');

    const tuesday = JSON.parse(await s.ok(['board', '--at', '2026-11-17', '--json']));
    expect(tuesday.tickets).toEqual([
      {
        id: 'WEB-1',
        title: 'Send sign-in links by email',
        status: 'done',
        assignee: 'agent:claude',
        sprint: 'S1',
        points: 3,
      },
      {
        id: 'WEB-2',
        title: 'Expire sign-in links after 15 minutes',
        status: 'todo',
        sprint: 'S1',
        points: 2,
      },
      {
        id: 'WEB-3',
        title: 'Rate-limit sign-in attempts per address',
        status: 'todo',
        sprint: 'S1',
        points: 1,
      },
    ]);
    expect(tuesday.first).toMatch(/^2026-11-16T09:/);

    const wednesday = await s.ok(['board', '--at', '2026-11-18T12:00:00Z']);
    expect(wednesday).toContain('Expire sign-in links after 10 minutes');

    const before = await s.clara(['board', '--at', '2026-11-01']);
    expect(before.code).toBe(0);
    expect(before.out).toContain('No ticket existed yet. The log starts at 2026-11-16 09:');
    expect(before.err).toContain('The log starts on 2026-11-16');
  });

  it('board --at refuses a query and a moment it cannot read', async () => {
    const narrowed = await s.clara(['board', 'label:auth', '--at', '2026-11-17']);
    expect(narrowed.code).toBe(2);
    expect(narrowed.err).toContain('A query cannot narrow the board at a past moment.');
    const unread = await s.clara(['board', '--at', 'last tuesday']);
    expect(unread.code).toBe(2);
    expect(unread.err).toContain('2026-11-12T15:00:00Z');
  });
});

describe('insights on a new board', () => {
  it('say what to do next when there is nothing to read yet', async () => {
    const s = cliSession();
    await s.ok(['init', '--yes', '--key', 'NEW', '--name', 'New']);
    expect(await s.ok(['stats'])).toContain('Nothing was done in these 28 days.');
    expect(await s.ok(['retro'])).toContain('Nothing was done in these 28 days.');
    expect(await s.ok(['forecast'])).toContain('Nothing is left to do');
    expect(await s.ok(['scorecard'])).toContain('clara start <id>');
    expect(await s.ok(['scorecard', '--export'])).toBe('');
    expect(await s.ok(['board', '--at', '2026-11-16'])).toContain(
      'There were no tickets on the board then.',
    );
  });
});
