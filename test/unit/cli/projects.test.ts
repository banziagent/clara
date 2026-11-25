/**
 * Every Clara project on this machine (D-166): a command marks its board under
 * `CLARA_HOME/projects/` at most once an hour, and the list is read from those marks and from
 * the board caches, newest first, leaving out what is not a board folder that is still there.
 */
import fs from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MARK_EVERY_MS, markProject } from '../../../cli/cache.js';
import { knownBoards, projectCard } from '../../../cli/projects.js';
import { fixedEnv } from '../../../library/env.js';
import { serializeConfig } from '../../../library/format/config.js';
import { serializeTicket } from '../../../library/format/ticket.js';
import { diskStorage } from '../../../library/storage/fs.js';
import { makeConfig, makeTicket } from '../../helpers/factory.js';
import { tempDir } from '../../helpers/tmp.js';

/** A board folder on disk, with a config and the given tickets. */
async function board(root: string, name: string, tickets = 0): Promise<string> {
  const dir = join(fs.realpathSync.native(root), name, '.clara');
  await diskStorage(dir, { fsync: false }).commit(
    [
      { type: 'write', path: 'config.json', content: serializeConfig(makeConfig()) },
      ...Array.from({ length: tickets }, (_, n) => ({
        type: 'write' as const,
        path: `tickets/GEN-${n + 1}.md`,
        content: serializeTicket(makeTicket({ id: `GEN-${n + 1}` })),
      })),
    ],
    'seed',
  );
  return dir;
}

function setUp() {
  const root = tempDir('clara-projects-');
  const env = { CLARA_HOME: join(root, 'home') };
  const marks = join(env.CLARA_HOME, 'projects');
  return { root, env, marks };
}

describe('the marks a command leaves', () => {
  it('names the board, for this person only, and is renewed at most once an hour', async () => {
    const { root, env, marks } = setUp();
    const shop = await board(root, 'shop');
    markProject(env, shop, Date.now());
    const [file] = fs.readdirSync(marks);
    expect(file).toMatch(/^[0-9a-f]{32}\.json$/);
    const path = join(marks, file as string);
    expect(JSON.parse(fs.readFileSync(path, 'utf8'))).toEqual({ board: shop });
    if (process.platform !== 'win32') {
      expect(fs.statSync(marks).mode & 0o777).toBe(0o700);
      expect(fs.statSync(path).mode & 0o777).toBe(0o600);
    }

    const old = new Date(Date.now() - MARK_EVERY_MS / 2);
    fs.utimesSync(path, old, old);
    markProject(env, shop, Date.now());
    expect(Math.abs(fs.statSync(path).mtimeMs - old.getTime())).toBeLessThan(1);

    const older = new Date(Date.now() - MARK_EVERY_MS - 1000);
    fs.utimesSync(path, older, older);
    markProject(env, shop, Date.now());
    expect(fs.statSync(path).mtimeMs).toBeGreaterThan(older.getTime() + 1000);
    expect(fs.readdirSync(marks)).toEqual([file]);
  });

  it('leaves no mark for a folder that is not there', () => {
    const { root, env, marks } = setUp();
    markProject(env, join(root, 'gone', '.clara'));
    expect(fs.existsSync(marks)).toBe(false);
  });
});

describe('knownBoards', () => {
  it('lists each board once, the one used last first', async () => {
    const { root, env } = setUp();
    const shop = await board(root, 'shop');
    const pay = await board(root, 'pay');
    markProject(env, shop);
    markProject(env, pay);
    const [a, b] = fs.readdirSync(join(env.CLARA_HOME, 'projects'));
    const at = (name: string, ms: number) =>
      fs.utimesSync(join(env.CLARA_HOME, 'projects', name), new Date(ms), new Date(ms));
    const now = Math.floor(Date.now() / 1000) * 1000;
    const first = JSON.parse(
      fs.readFileSync(join(env.CLARA_HOME, 'projects', a as string), 'utf8'),
    );
    at(a as string, now - 10_000);
    at(b as string, now - 20_000);
    // A board's cache names it too; the newer of the two times counts.
    const cache = join(env.CLARA_HOME, 'cache');
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(join(cache, `${'0'.repeat(32)}.json`), JSON.stringify({ board: first.board }));
    fs.utimesSync(join(cache, `${'0'.repeat(32)}.json`), new Date(now), new Date(now));

    const known = knownBoards(env);
    expect(known.map((each) => each.board)).toEqual([
      first.board,
      first.board === shop ? pay : shop,
    ]);
    expect(known[0]).toEqual({
      board: first.board,
      root: join(first.board, '..'),
      used: new Date(now).toISOString(),
    });
  });

  it('leaves out a folder since deleted, one not named .clara, and a file that is not a mark', async () => {
    const { root, env } = setUp();
    const shop = await board(root, 'shop');
    markProject(env, shop);
    const marks = join(env.CLARA_HOME, 'projects');
    fs.writeFileSync(
      join(marks, 'a.json'),
      JSON.stringify({ board: join(root, 'gone', '.clara') }),
    );
    fs.writeFileSync(join(marks, 'b.json'), JSON.stringify({ board: root }));
    fs.writeFileSync(join(marks, 'c.json'), '{"board": 7}');
    fs.writeFileSync(join(marks, 'd.json'), 'not json');
    fs.writeFileSync(join(marks, 'e.txt'), JSON.stringify({ board: shop }));
    expect(knownBoards(env).map((each) => each.board)).toEqual([shop]);
  });

  it('is empty on a machine where no command has run', () => {
    expect(knownBoards(setUp().env)).toEqual([]);
  });
});

describe('projectCard', () => {
  it('counts the tickets by status as the board says', async () => {
    const { root } = setUp();
    const shop = await board(root, 'shop', 2);
    const card = await projectCard(
      { board: shop, root: join(shop, '..'), used: new Date(0).toISOString() },
      'ada',
      fixedEnv(),
    );
    expect(card.problem).toBeUndefined();
    expect(card).toMatchObject({ name: makeConfig().name, key: makeConfig().key, needs_you: 0 });
    expect(Object.values(card.tickets).reduce((sum, n) => sum + n, 0)).toBe(2);
    expect(card.problem).toBeUndefined();
  });

  it('says what is wrong with a board it cannot read, and keeps the rest of the list', async () => {
    const { root } = setUp();
    const broken = join(root, 'broken', '.clara');
    fs.mkdirSync(broken, { recursive: true });
    fs.writeFileSync(join(broken, 'config.json'), '{ not json');
    const card = await projectCard(
      { board: broken, root: join(broken, '..'), used: new Date(0).toISOString() },
      'ada',
      fixedEnv(),
    );
    expect(card.name).toBe('broken');
    expect(card.problem?.code).toMatch(/^[A-Z_]+$/);
    expect(card.problem?.hint).toBeTruthy();
  });
});
