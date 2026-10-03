import fs from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type KeptCache, openCache, SETTLE_MS, saveCache } from '../../../cli/cache.js';
import { serializeConfig } from '../../../library/format/config.js';
import { serializeTicket } from '../../../library/format/ticket.js';
import { loadBoard } from '../../../library/ops/load.js';
import { diskStorage } from '../../../library/storage/fs.js';
import { makeConfig, makeTicket } from '../../helpers/factory.js';
import { tempDir } from '../../helpers/tmp.js';

/** A board of two tickets on disk, and a CLARA_HOME of its own. */
async function setUp() {
  const root = tempDir('clara-cache-');
  const board = join(root, 'repo', '.clara');
  const env = { CLARA_HOME: join(root, 'home') };
  await diskStorage(board, { fsync: false }).commit(
    [
      { type: 'write', path: 'config.json', content: serializeConfig(makeConfig()) },
      { type: 'write', path: 'tickets/GEN-1.md', content: serializeTicket(makeTicket()) },
      {
        type: 'write',
        path: 'tickets/GEN-2.md',
        content: serializeTicket(makeTicket({ id: 'GEN-2', title: 'Send the code by email' })),
      },
    ],
    'seed',
  );
  const cacheDir = join(env.CLARA_HOME, 'cache');
  const cacheFiles = (): string[] => (fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir) : []);
  return { root, board, env, cacheDir, cacheFiles };
}

/** Long enough after now that every file written so far has settled. */
const later = (): number => Date.now() + SETTLE_MS + 1000;

/** Opens the cache, reads the board through it, and saves it, as one command does. */
async function command(
  env: Record<string, string>,
  board: string,
  startedAt: number,
): Promise<KeptCache> {
  const kept = openCache(env, board, startedAt);
  await loadBoard(diskStorage(board), kept.cache);
  saveCache(env, kept);
  return kept;
}

describe('the board cache the CLI keeps', () => {
  it('keeps settled files under CLARA_HOME/cache, for this person only, and none in the repo', async () => {
    const { root, board, env, cacheDir, cacheFiles } = await setUp();
    const before = fs.readdirSync(join(root, 'repo'), { recursive: true }).sort();
    await command(env, board, later());

    expect(cacheFiles()).toHaveLength(1);
    expect(cacheFiles()[0]).toMatch(/^[0-9a-f]{32}\.json$/);
    expect(fs.readdirSync(join(root, 'repo'), { recursive: true }).sort()).toEqual(before);
    if (process.platform !== 'win32') {
      expect(fs.statSync(cacheDir).mode & 0o777).toBe(0o700);
      expect(fs.statSync(join(cacheDir, cacheFiles()[0] as string)).mode & 0o777).toBe(0o600);
    }

    const next = openCache(env, board, later());
    expect([...next.held.keys()]).toEqual(['tickets/GEN-1.md', 'tickets/GEN-2.md']);
    expect(next.cache.files.get('tickets/GEN-2.md')?.parsed).toMatchObject({
      ok: true,
      value: { id: 'GEN-2', title: 'Send the code by email' },
    });
  });

  it('keeps no file that changed in the moments before the command started', async () => {
    const { board, env, cacheFiles } = await setUp();
    // The files were just written: a second change in the same clock tick could keep the tag.
    await command(env, board, Date.now());
    expect(cacheFiles()).toEqual([]);

    await command(env, board, later());
    fs.writeFileSync(
      join(board, 'tickets', 'GEN-1.md'),
      serializeTicket(makeTicket({ title: 'Changed' })),
    );
    const kept = await command(env, board, Date.now() + 1000);
    expect(kept.cache.files.get('tickets/GEN-1.md')?.parsed).toMatchObject({
      value: { title: 'Changed' },
    });
    // GEN-1 changed a moment ago, so what is kept is still what was kept before.
    const next = openCache(env, board, later());
    expect(next.held.get('tickets/GEN-1.md')).toBe(kept.held.get('tickets/GEN-1.md'));
    expect(next.cache.files.get('tickets/GEN-1.md')?.parsed).not.toMatchObject({
      value: { title: 'Changed' },
    });
    // Which is never used: its tag is not the file's.
    const board2 = await loadBoard(diskStorage(board), next.cache);
    expect(board2.tickets.get('GEN-1')?.title).toBe('Changed');
  });

  it('writes the cache only when it would spare the next command some reading', async () => {
    const { board, env, cacheDir, cacheFiles } = await setUp();
    await command(env, board, later());
    const file = join(cacheDir, cacheFiles()[0] as string);
    const old = new Date('2026-11-01T09:00:00Z');
    fs.utimesSync(file, old, old);

    await command(env, board, later());
    expect(fs.statSync(file).mtime).toEqual(old);

    // A ticket leaves the board: the entry left behind can never match, so it is no reason
    // to write; the next write leaves it out.
    fs.rmSync(join(board, 'tickets', 'GEN-2.md'));
    await command(env, board, later());
    expect(fs.statSync(file).mtime).toEqual(old);

    fs.writeFileSync(
      join(board, 'tickets', 'GEN-3.md'),
      serializeTicket(makeTicket({ id: 'GEN-3' })),
    );
    await command(env, board, later());
    expect(fs.statSync(file).mtime).not.toEqual(old);
    expect([...openCache(env, board, later()).held.keys()]).toEqual([
      'tickets/GEN-1.md',
      'tickets/GEN-3.md',
    ]);
  });

  it('is empty when its file cannot be read, is cut short, or is not one it wrote', async () => {
    const { board, env, cacheDir, cacheFiles } = await setUp();
    await command(env, board, later());
    const file = join(cacheDir, cacheFiles()[0] as string);
    const good = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    const text = JSON.stringify(good);

    const wrong = [
      text.slice(0, text.length / 2),
      'null',
      '[]',
      '"cache"',
      JSON.stringify({ ...good, layout: 2 }),
      JSON.stringify({ ...good, build: 'another build' }),
      JSON.stringify({ ...good, board: join(cacheDir, 'another', '.clara') }),
      JSON.stringify({ ...good, files: {} }),
      JSON.stringify({ ...good, files: [['tickets/GEN-1.md']] }),
    ];
    for (const content of wrong) {
      fs.writeFileSync(file, content);
      const kept = openCache(env, board, later());
      expect(kept.cache.files.size, content.slice(0, 60)).toBe(0);
      expect(kept.held.size).toBe(0);
    }
    fs.rmSync(file);
    expect(openCache(env, board, later()).cache.files.size).toBe(0);

    // And the board still reads in full, and the cache is written again.
    const kept = await command(env, board, later());
    expect(kept.cache.files.size).toBe(2);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(good);
  });

  it('keeps one cache per board, by its real path', async () => {
    const { root, board, env, cacheFiles } = await setUp();
    await command(env, board, later());
    const other = await setUp();
    await command(env, other.board, later());
    expect(cacheFiles()).toHaveLength(2);

    if (process.platform !== 'win32') {
      // The same board reached through a link is the same board.
      const link = join(root, 'link');
      fs.symlinkSync(join(root, 'repo'), link);
      expect(openCache(env, join(link, '.clara'), later()).held.size).toBe(2);
      await command(env, join(link, '.clara'), later());
      expect(cacheFiles()).toHaveLength(2);
    }
  });

  it('keeps nothing for a board that does not exist', async () => {
    const { root, env, cacheFiles } = await setUp();
    const missing = join(root, 'nowhere', '.clara');
    const kept = openCache(env, missing, later());
    expect(kept.cache.files.size).toBe(0);
    kept.cache.files.set('tickets/GEN-1.md', {
      tag: `1-0-0-1`,
      parsed: { ok: false, problem: { path: 'tickets/GEN-1.md', message: 'gone', hint: '' } },
    });
    saveCache(env, kept);
    expect(cacheFiles()).toEqual([]);
  });

  it('leaves the board readable when CLARA_HOME cannot be written', async () => {
    const { root, board } = await setUp();
    const blocked = join(root, 'blocked');
    fs.writeFileSync(blocked, 'a file where a folder should be');
    const env = { CLARA_HOME: blocked };
    const kept = await command(env, board, later());
    expect(kept.cache.files.size).toBe(2);
    expect(fs.readFileSync(blocked, 'utf8')).toBe('a file where a folder should be');
    expect(fs.readdirSync(root).filter((name) => name.includes('.tmp'))).toEqual([]);
  });
});
