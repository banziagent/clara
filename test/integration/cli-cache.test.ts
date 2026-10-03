/**
 * The CLI remembers the parsed board between commands (D-042). What it prints must be what
 * the board's files say, whoever changed them and however, with the cache warm, cold or
 * broken.
 */
import fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SETTLE_MS } from '../../cli/cache.js';
import { type CliOptions, type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

afterEach(() => {
  vi.useRealTimers();
});

/** Every file under a folder, `.git` aside, with its contents. */
function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const full = join(entry.parentPath, entry.name);
    const path = full.slice(dir.length + 1);
    if (entry.isFile() && !path.startsWith('.git')) files[path] = fs.readFileSync(full, 'utf8');
  }
  return files;
}

async function setUp() {
  const s = cliSession();
  const home = tempDir('clara-home-');
  const options: CliOptions = { env: { CLARA_HOME: home } };
  await s.ok(['init', '--yes', '--key', 'WEB', '--name', 'Web app'], options);
  await s.ok(['add', 'Add email sign-in', '--priority', 'p1'], options);
  await s.ok(['add', 'Send the sign-in code by email'], options);
  await s.ok(['add', 'Rate-limit sign-in attempts'], options);
  const cacheDir = join(home, 'cache');
  return {
    s,
    home,
    options,
    cacheDir,
    cacheFiles: (): string[] => (fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir) : []),
    /** Runs Clara once every file written so far has settled, by the machine's clock. */
    async settled(args: readonly string[], session: CliSession = s): Promise<string> {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + SETTLE_MS + 60_000);
      try {
        return await session.ok(args, options);
      } finally {
        vi.useRealTimers();
      }
    },
  };
}

describe('the board the CLI remembers between commands', () => {
  it('prints the same with the cache warm as without it, and keeps it outside the repo', async () => {
    const { s, options, cacheFiles, settled } = await setUp();
    const repo = snapshot(s.dir);
    const cold = await s.ok(['list'], options);
    // Every file was written a moment ago, so nothing is kept yet.
    expect(cacheFiles()).toEqual([]);

    expect(await settled(['list'])).toBe(cold);
    expect(cacheFiles()).toHaveLength(1);
    expect(await settled(['list'])).toBe(cold);
    expect(await settled(['list', '--json'])).toBe(await s.ok(['list', '--json'], options));
    expect(snapshot(s.dir)).toEqual(repo);
  });

  it('sees a change made through Clara', async () => {
    const { s, options, settled } = await setUp();
    await settled(['list']);
    await s.ok(['edit', 'WEB-2', '--title', 'Send the sign-in code by text'], options);
    await s.ok(['move', 'WEB-3', 'in_progress'], options);
    const listed = await settled(['list']);
    expect(listed).toContain('Send the sign-in code by text');
    expect(listed).not.toContain('Send the sign-in code by email');
    expect(await settled(['show', 'WEB-3', '--json'])).toContain('"status": "in_progress"');
  });

  it('sees a change made outside Clara, even one of the same length', async () => {
    const { s, options, settled } = await setUp();
    await settled(['list']);
    const file = join(s.dir, '.clara', 'tickets', 'WEB-1.md');
    const before = fs.readFileSync(file, 'utf8');
    const after = before.replace('Add email sign-in', 'Add email sign-up');
    expect(after.length).toBe(before.length);
    fs.writeFileSync(file, after);
    expect(await settled(['show', 'WEB-1'])).toContain('Add email sign-up');
    expect(await s.ok(['show', 'WEB-1'], options)).toContain('Add email sign-up');

    fs.rmSync(join(s.dir, '.clara', 'tickets', 'WEB-3.md'));
    expect(await settled(['list'])).not.toContain('Rate-limit sign-in attempts');

    fs.writeFileSync(file, 'not a ticket');
    const broken = await s.clara(['show', 'WEB-1'], options);
    expect(broken.code).not.toBe(0);
  });

  it('reads the board in full when the cache is broken, and mends it', async () => {
    const { s, options, cacheDir, cacheFiles, settled } = await setUp();
    const cold = await s.ok(['list'], options);
    await settled(['list']);
    const file = join(cacheDir, cacheFiles()[0] as string);
    const good = fs.readFileSync(file, 'utf8');

    fs.writeFileSync(file, good.slice(0, good.length / 2));
    expect(await settled(['list'])).toBe(cold);
    expect(fs.readFileSync(file, 'utf8')).toBe(good);

    fs.rmSync(cacheDir, { recursive: true });
    expect(await settled(['list'])).toBe(cold);
    expect(cacheFiles()).toHaveLength(1);
  });
});
