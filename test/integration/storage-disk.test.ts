/**
 * The disk adapter with real, separate processes working on one `.clara` folder: racing
 * commits, many writers, processes that die in the middle of a commit, and a reader that
 * looks while a writer writes. The child processes are the scripts in `test/fixtures/storage`.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fixedEnv } from '../../library/env.js';
import { loadLog } from '../../library/log/log.js';
import { execute } from '../../library/ops/engine.js';
import { projectInit } from '../../library/ops/project.js';
import { ticketCreate, ticketGet } from '../../library/ops/tickets.js';
import type { DiskStorage } from '../../library/storage/fs.js';
import { diskStorage } from '../../library/storage/fs.js';
import { tempDir } from '../helpers/tmp.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

interface Child {
  /** The exit code, once the process has ended. */
  done: Promise<number | null>;
  /** True once the process has ended. */
  ended: () => boolean;
}

/** Starts a fixture script in its own Node process. Its output is shown if it fails. */
function start(script: string, ...args: string[]): Child {
  const file = fileURLToPath(new URL(`../fixtures/storage/${script}.ts`, import.meta.url));
  const child = spawn(process.execPath, ['--import', 'tsx', file, ...args], {
    cwd: ROOT,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  let ended = false;
  const done = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => {
      ended = true;
      resolve(code);
    });
  });
  return { done, ended: () => ended };
}

/**
 * Starts `count` copies of a script that each write a "ready" file and then wait for the
 * start file, and lets them all go at the same moment.
 */
async function startTogether(
  count: number,
  script: string,
  args: (index: number) => string[],
): Promise<(number | null)[]> {
  const control = tempDir('clara-control-');
  const go = join(control, 'go');
  const ready = Array.from({ length: count }, (_, index) => join(control, `ready-${index}`));
  const children = ready.map((file, index) => start(script, ...args(index), file, go));
  while (!ready.every((file) => existsSync(file))) {
    if (children.some((child) => child.ended()))
      throw new Error(`${script} ended before the start`);
    await sleep(5);
  }
  writeFileSync(go, '');
  return Promise.all(children.map((child) => child.done));
}

const counter = (version: string): number => Number.parseInt(version, 10);

async function textOf(storage: DiskStorage, path: string): Promise<string | undefined> {
  return (await storage.read(path))?.content;
}

/** Everything a caller can see of the board: the version, every path, tag and text. */
async function everything(storage: DiskStorage): Promise<unknown> {
  const version = await storage.version();
  const entries = await storage.list('');
  const texts = await Promise.all(entries.map((entry) => textOf(storage, entry.path)));
  return { version, entries, texts };
}

describe('disk storage across processes', () => {
  it('lets exactly one of eight racing processes win', async () => {
    const dir = join(tempDir('clara-race-'), '.clara');
    const storage = diskStorage(dir);
    await storage.commit(
      [{ type: 'write', path: 'tickets/GEN-1.md', content: 'nobody\n' }],
      'seed',
    );

    const codes = await startTogether(8, 'race', (index) => [dir, String(index)]);

    expect(codes.filter((code) => code === 0)).toHaveLength(1);
    expect(codes.filter((code) => code === 3)).toHaveLength(7);
    const winner = codes.indexOf(0);
    expect(await textOf(storage, 'tickets/GEN-1.md')).toBe(`holder ${winner}\n`);
    expect(await textOf(storage, 'activity/log.jsonl')).toBe(`claimed ${winner}\n`);
    expect(counter(await storage.version())).toBe(2);
  });

  it('gives a ticket to exactly one of eight agents claiming it at once', async () => {
    const root = tempDir('clara-claim-');
    const dir = join(root, '.clara');
    const session = { storage: diskStorage(dir), env: fixedEnv() };
    await execute(projectInit, session, 'sherwin', { key: 'GEN', name: 'Race' });
    await execute(ticketCreate, session, 'sherwin', { title: 'Email links' });

    const codes = await startTogether(8, 'claim', (index) => [dir, String(index)]);

    const results = codes.map((_, index) => readFileSync(join(root, `result-${index}`), 'utf8'));
    expect(codes.filter((code) => code === 0)).toHaveLength(1);
    expect(codes.filter((code) => code === 3)).toHaveLength(7);
    const winner = codes.indexOf(0);
    expect(results.filter((result) => result === 'CLAIM_HELD')).toHaveLength(7);

    const ticket = (await execute(ticketGet, session, 'sherwin', { id: 'GEN-1' })).value.ticket;
    expect(ticket).toMatchObject({ status: 'in_progress', assignee: `agent:racer-${winner}` });
    const { events } = await loadLog(session.storage);
    expect(events.filter((event) => event.kind === 'claimed')).toMatchObject([
      { actor: `agent:racer-${winner}`, ticket: 'GEN-1' },
    ]);
  });

  it('loses no update when six processes append to one file', async () => {
    const dir = join(tempDir('clara-append-'), '.clara');
    const workers = 6;
    const commits = 25;

    const codes = await startTogether(workers, 'append', (index) => [
      dir,
      String(index),
      String(commits),
    ]);

    expect(codes).toEqual(Array.from({ length: workers }, () => 0));
    const storage = diskStorage(dir);
    const log = (await textOf(storage, 'activity/log.jsonl')) ?? '';
    expect(log.endsWith('\n')).toBe(true);
    // Every line parses, so no two appends were mixed, and every line is there exactly once.
    const lines = log
      .slice(0, -1)
      .split('\n')
      .map((line) => JSON.parse(line) as { worker: string; n: number; text: string });
    expect(lines).toHaveLength(workers * commits);
    expect(lines.every((line) => line.text === 'x'.repeat(200))).toBe(true);
    expect(new Set(lines.map((line) => `${line.worker}/${line.n}`)).size).toBe(workers * commits);
    for (let worker = 0; worker < workers; worker += 1) {
      const own = lines.filter((line) => line.worker === String(worker)).map((line) => line.n);
      expect(own).toEqual(Array.from({ length: commits }, (_, n) => n));
      expect(await textOf(storage, `workers/${worker}.md`)).toBe(`${commits - 1}\n`);
    }
    expect(counter(await storage.version())).toBe(workers * commits);
  });

  /** A board at version 1 with a ticket and one line in the log. */
  async function seeded(): Promise<{ dir: string; version: string }> {
    const dir = join(tempDir('clara-crash-'), '.clara');
    const { version } = await diskStorage(dir).commit(
      [
        { type: 'write', path: 'tickets/GEN-1.md', content: 'old ticket\n' },
        { type: 'append', path: 'activity/log.jsonl', content: 'first\n' },
      ],
      'seed',
    );
    return { dir, version };
  }

  it.each(['journaled', 'applied-one', 'applied-all', 'versioned'])(
    'finishes the commit of a process that died at "%s"',
    async (step) => {
      const { dir } = await seeded();

      expect(await start('crash', dir, step).done).toBe(7);

      // Another process comes along. Asking for the version is enough to finish the commit.
      const storage = diskStorage(dir);
      expect(counter(await storage.version())).toBe(2);
      expect(await textOf(storage, 'tickets/GEN-2.md')).toBe('new ticket\n');
      expect(await textOf(storage, 'activity/log.jsonl')).toBe('first\nsecond\n');
      expect(await storage.read('tickets/GEN-1.md')).toBeNull();
      expect(existsSync(join(dir, '.local', 'storage', 'journal.json'))).toBe(false);

      // A second recovery finds nothing to do: not one file is touched again.
      const recovered = await everything(storage);
      const again = diskStorage(dir);
      expect(await everything(again)).toEqual(recovered);

      const { version } = await again.commit(
        [{ type: 'append', path: 'activity/log.jsonl', content: 'third\n' }],
        'after the crash',
      );
      expect(counter(version)).toBe(3);
      expect(await textOf(again, 'activity/log.jsonl')).toBe('first\nsecond\nthird\n');
    },
  );

  it('leaves no trace of a commit whose process died before the journal', async () => {
    const { dir, version } = await seeded();
    const before = await everything(diskStorage(dir));

    expect(await start('crash', dir, 'locked').done).toBe(7);

    // The dead process still holds the lock file, and nothing else.
    expect(existsSync(join(dir, '.local', 'storage', 'lock'))).toBe(true);
    const storage = diskStorage(dir);
    expect(await storage.version()).toBe(version);
    expect(await everything(storage)).toEqual(before);

    const next = await storage.commit(
      [{ type: 'write', path: 'tickets/GEN-3.md', content: 'still usable\n' }],
      'after the crash',
      version,
    );
    expect(counter(next.version)).toBe(2);
    expect(await textOf(storage, 'tickets/GEN-3.md')).toBe('still usable\n');
    expect(existsSync(join(dir, '.local', 'storage', 'lock'))).toBe(false);
  });

  it('does not finish the commit of a dead process over a file that changed since', async () => {
    const { dir, version } = await seeded();
    const journal = join(dir, '.local', 'storage', 'journal.json');
    expect(await start('crash', dir, 'journaled').done).toBe(7);
    // Before Clara runs again, a `git pull` brings a teammate's events into the log.
    const log = join(dir, 'activity', 'log.jsonl');
    writeFileSync(log, 'first\ntheirs\n');

    const storage = diskStorage(dir);
    await expect(storage.version()).rejects.toMatchObject({
      code: 'STORAGE_ERROR',
      message: expect.stringContaining('"activity/log.jsonl"'),
    });
    // The teammate's line is kept, and nothing else of the dead commit was applied either.
    expect(readFileSync(log, 'utf8')).toBe('first\ntheirs\n');
    expect(await textOf(storage, 'tickets/GEN-1.md')).toBe('old ticket\n');
    expect(await storage.read('tickets/GEN-2.md')).toBeNull();
    expect(existsSync(journal)).toBe(true);

    rmSync(journal);
    expect(await storage.version()).toBe(version);
  });

  it('waits for a living process whose commit is slow instead of taking its lock', async () => {
    const dir = join(tempDir('clara-slow-'), '.clara');
    const control = tempDir('clara-control-');
    // One commit that stops after its first file until the test lets it go on.
    const writer = start('writer', dir, '1', '1', control);
    while (!existsSync(join(control, 'mid-1'))) {
      if (writer.ended()) throw new Error('The writer ended before its commit was half done.');
      await sleep(2);
    }
    await sleep(50);

    // The lock is far older than staleLockMs, but the process that holds it still runs.
    const storage = diskStorage(dir, { staleLockMs: 10, lockTimeoutMs: 300 });
    const late = { type: 'write', path: 'pair/right.md', content: 'late\n' } as const;
    try {
      await expect(storage.commit([late], 'impatient')).rejects.toMatchObject({ code: 'LOCKED' });
    } finally {
      // The writer goes on in any case, so a failing test leaves no process behind.
      writeFileSync(join(control, 'go-1'), '');
    }
    expect(await writer.done).toBe(0);
    expect(counter(await storage.version())).toBe(1);
    expect(await textOf(storage, 'pair/right.md')).toBe('1\n');
    const { version } = await storage.commit([late], 'patient');
    expect(counter(version)).toBe(2);
    expect(await textOf(storage, 'pair/right.md')).toBe('late\n');
  });

  it('never shows a reader half a commit', async () => {
    const dir = join(tempDir('clara-reader-'), '.clara');
    const control = tempDir('clara-control-');
    const held = 3;
    const commits = 40;
    const storage = diskStorage(dir);
    const writer = start('writer', dir, String(commits), String(held), control);
    const onDisk = (name: string): string | undefined => {
      const file = join(dir, 'pair', name);
      return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    };

    /**
     * Reads the three files the way a careful reader does. Returns the commit it saw, after
     * checking that the files are in step, or nothing when a commit happened during the read.
     */
    const look = async (): Promise<number | undefined> => {
      const before = await storage.version();
      const left = await textOf(storage, 'pair/left.md');
      const log = await textOf(storage, 'pair/log.jsonl');
      const right = await textOf(storage, 'pair/right.md');
      // The same version before and after means that no commit touched the files in between.
      if ((await storage.version()) !== before) return undefined;
      const n = counter(before);
      const text = n === 0 ? undefined : `${n}\n`;
      expect({ left, right, lines: log?.split('\n').length }).toEqual({
        left: text,
        right: text,
        lines: n === 0 ? undefined : n + 1,
      });
      return n;
    };

    // The writer stops in the middle of its first commits until it is told to go on.
    const early: Promise<number | undefined>[] = [];
    for (let n = 1; n <= held; n += 1) {
      while (!existsSync(join(control, `mid-${n}`))) {
        if (writer.ended()) throw new Error('The writer ended before its commits were done.');
        await sleep(2);
      }
      // On disk the commit is half done: the first file is new, the last one is not.
      expect(onDisk('left.md')).toBe(`${n}\n`);
      expect(onDisk('right.md')).toBe(n === 1 ? undefined : `${n - 1}\n`);
      // A reader that comes now is made to wait until the commit is whole.
      let waiting = true;
      const settle = (): void => {
        waiting = false;
      };
      const looking = look();
      looking.then(settle, settle);
      early.push(looking);
      await sleep(40);
      expect(waiting).toBe(true);
      writeFileSync(join(control, `go-${n}`), '');
    }

    // From here the writer runs freely, and the reader looks as often as it can.
    while (!writer.ended()) {
      await look();
      // Lets the event that says the writer has ended through.
      await nextTurn();
    }

    expect(await writer.done).toBe(0);
    expect(await look()).toBe(commits);
    for (const [index, seen] of (await Promise.all(early)).entries()) {
      // Each held-back reader saw the commit it waited for, or a later one, never an earlier.
      expect(seen ?? commits).toBeGreaterThanOrEqual(index + 1);
    }
  });
});
