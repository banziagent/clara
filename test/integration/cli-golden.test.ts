/**
 * Golden files for what Clara prints. A change to any of these is a change people see, so
 * it shows up in review as a diff of `test/fixtures/cli/`. Update them on purpose with
 * `npx vitest run test/integration/cli-golden.test.ts -u`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { removeDir } from '../helpers/tmp.js';

const golden = (name: string) => `../fixtures/cli/${name}.txt`;
const AGENT = ['--as', 'agent:claude'];

/** A small board in the middle of a week: a sprint, a release, work in every state. */
async function sampleBoard(): Promise<CliSession> {
  const s = cliSession({ shared: true });
  await s.ok(['init', '--yes', '--key', 'WEB', '--name', 'Web app']);
  await s.ok(['sprint', 'create', 'Sign-in week', '--start', '2026-11-16', '--end', '2026-11-27']);
  await s.ok(['release', 'create', 'v0.3.0', 'Sign-in', '--date', '2026-12-01']);
  const add = (title: string, ...flags: string[]) =>
    s.ok(['add', title, '--sprint', 'S1', '--release', 'v0.3.0', ...flags]);
  await add('Send sign-in links by email', '-p', 'p1', '-l', 'auth', '--points', '3');
  await add('Expire sign-in links after 15 minutes', '--depends-on', '1', '--points', '2');
  await add('Rate-limit sign-in attempts per address', '-p', 'p0', '-l', 'auth,security');
  await add('Show a friendly page for a used link', '-t', 'chore', '--points', '1');
  await s.ok(['add', 'Dark mode for the settings page', '-p', 'p3', '-t', 'story']);
  await s.ok(['sprint', 'start', 'S1']);

  await s.ok(['claim', '1', ...AGENT]);
  await s.ok(['checkpoint', '1', 'Postmark client wired; templates next', ...AGENT]);
  await s.ok(['complete', '1', 'Links go out through Postmark', ...AGENT]);
  await s.ok(['approve', '1', 'Small and clear']);
  await s.ok(['claim', '2', ...AGENT]);
  await s.ok(['block', '2', 'Clock skew', '--question', 'Trust the client clock?', ...AGENT]);
  await s.ok(['claim', '3']);
  await s.ok(['complete', '3', 'Five tries per address per hour']);
  await s.ok(['comment', '3', 'Should this also cover the API?', ...AGENT]);
  return s;
}

describe('help', () => {
  it.each([
    ['help', ['--help']],
    ['help-add', ['add', '--help']],
    ['help-sprint', ['sprint', '--help']],
    ['help-verify', ['verify', '--help']],
  ])('%s', async (name, args) => {
    const s = cliSession();
    await expect(await s.ok(args)).toMatchFileSnapshot(golden(name));
  });
});

describe('a board in the middle of a week', () => {
  let s: CliSession;
  beforeAll(async () => {
    s = await sampleBoard();
  });
  afterAll(() => removeDir(s.dir));

  it.each([
    ['home', []],
    ['list', ['list']],
    ['list-filtered', ['list', 'label:auth', 'status:in_progress,in_review']],
    ['show', ['show', '1']],
    ['show-blocked', ['show', '2']],
    ['board', ['board']],
    ['status', ['status']],
    ['inbox', ['inbox']],
    ['next', ['next']],
    ['log', ['log', '1']],
    ['sprint-show', ['sprint', 'show']],
    ['sprint-list', ['sprint', 'list']],
    ['release-show', ['release', 'show', 'v0.3.0']],
    ['standup', ['standup']],
    ['search', ['search', 'sign-in']],
    ['stats', ['stats']],
    ['forecast', ['forecast']],
    ['scorecard', ['scorecard']],
    ['board-at', ['board', '--at', '2026-11-16']],
  ])('%s', async (name, args) => {
    await expect(await s.ok(args)).toMatchFileSnapshot(golden(name));
  });

  it('home --json carries what the home screen shows', async () => {
    const home = JSON.parse(await s.ok(['--json']));
    const ids = (tickets: Array<{ id: string }>) => tickets.map((ticket) => ticket.id);
    expect(home.board).toEqual({ key: 'WEB', name: 'Web app' });
    expect(home.active_sprint).toMatchObject({ id: 'S1', name: 'Sign-in week', end: '2026-11-27' });
    expect(ids(home.needs_you.blocked)).toEqual(['WEB-2']);
    expect(ids(home.needs_you.review)).toEqual(['WEB-3']);
    expect(home.in_progress).toEqual([]);
    expect(ids(home.ready)).toEqual(['WEB-4', 'WEB-5']);
    expect(home.ready_count).toBe(2);
    expect(home.problems).toEqual([]);
  });

  it('show --json', async () => {
    const value = JSON.parse(await s.ok(['show', '1', '--json']));
    await expect(`${JSON.stringify(value, null, 2)}\n`).toMatchFileSnapshot(golden('show-json'));
  });
});
