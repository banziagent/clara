/**
 * The disk adapter: first the suites every adapter passes, then what only a real folder can
 * get wrong: tags, links, locks left behind, commits cut short and disks that fail.
 */
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os, { hostname, tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import type { DiskStorage, DiskStorageOptions } from '../../../library/storage/fs.js';
import { diskLocalStore, diskStorage, diskTagTime } from '../../../library/storage/fs.js';
import type { Change, Storage, StorageChangeEvent } from '../../../library/storage/types.js';
import { localStoreConformance, storageConformance } from '../../conformance/storage.js';
import { tempDir } from '../../helpers/tmp.js';

// A board that does not exist yet: the first commit creates the folder.
storageConformance('disk', {
  create: async () => diskStorage(join(tempDir('clara-disk-'), '.clara')),
  reopen: async (storage) => diskStorage((storage as DiskStorage).dir),
});

// A folder that is already there, without fsync.
storageConformance('disk, existing folder, no fsync', {
  create: async () => diskStorage(tempDir('clara-disk-'), { fsync: false }),
  reopen: async (storage) => diskStorage((storage as DiskStorage).dir, { fsync: false }),
});

localStoreConformance('disk', {
  create: async () => diskLocalStore(join(tempDir('clara-disk-'), '.clara')),
});

/** A board in a new folder, with the paths of the files the adapter keeps for itself. */
function board(options?: DiskStorageOptions) {
  const dir = join(tempDir('clara-disk-'), '.clara');
  const home = join(dir, '.local', 'storage');
  return {
    dir,
    storage: diskStorage(dir, options),
    lock: join(home, 'lock'),
    steal: join(home, 'lock.steal'),
    journal: join(home, 'journal.json'),
    tmp: join(home, 'tmp'),
  };
}

const write = (path: string, content = 'x'): Change => ({ type: 'write', path, content });
const counter = (version: string): number => Number.parseInt(version, 10);

async function textOf(storage: Storage, path: string): Promise<string | undefined> {
  return (await storage.read(path))?.content;
}

async function pathsOf(storage: Storage): Promise<string[]> {
  return (await storage.list('')).map((entry) => entry.path);
}

/** Every file of the board and its text, read straight from the folder, without `.local`. */
function filesIn(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const name of fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const path = name.split(sep).join('/');
    if (path.startsWith('.local') || !fs.statSync(join(dir, name)).isFile()) continue;
    files[path] = fs.readFileSync(join(dir, name), 'utf8');
  }
  return files;
}

/** The ClaraError that `run` fails with. Any other outcome fails the test. */
async function failure(run: () => Promise<unknown>): Promise<ClaraError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error('Expected a ClaraError, but nothing was thrown.');
}

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  return (await failure(run)).code;
}

/** An error as the file system raises them. */
function errno(code: string): Error {
  return Object.assign(new Error(`${code}: simulated failure`), { code });
}

type Loose = Record<string, (...args: unknown[]) => unknown>;

/**
 * Puts `hook` in front of one function of `node:fs` until the test ends. The hook decides
 * per call whether to let it through with `call()`, to fail, or to do something first, which
 * is how a test places another process's action at an exact moment.
 */
function intercept(name: string, hook: (call: () => unknown, ...args: unknown[]) => unknown): void {
  const loose = fs as unknown as Loose;
  const real = loose[name] as (...args: unknown[]) => unknown;
  vi.spyOn(loose, name).mockImplementation((...args) => hook(() => real(...args), ...args));
}

/** Makes the adapter believe it runs on another system until the test ends. */
function onPlatform(name: NodeJS.Platform): void {
  const real = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;
  Object.defineProperty(process, 'platform', { ...real, value: name });
  onTestFinished(() => {
    Object.defineProperty(process, 'platform', real);
  });
}

/** The id of a process that has ended. */
function deadPid(): number {
  return spawnSync(process.execPath, ['-e', '']).pid;
}

/**
 * Writes a lock file as another holder would have: by default this very process, just now.
 * A string is written as it is. Returns the text of the file.
 */
function lockAs(
  file: string,
  owner: { pid?: number; host?: string; at?: number; nonce?: string } | string,
): string {
  const text =
    typeof owner === 'string'
      ? owner
      : JSON.stringify({
          pid: process.pid,
          host: hostname(),
          nonce: 'someone-else',
          at: Date.now(),
          ...owner,
        });
  fs.mkdirSync(dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return text;
}

/** Makes a file look as if it was last written `ms` ago. */
function age(file: string, ms: number): void {
  const then = new Date(Date.now() - ms);
  fs.utimesSync(file, then, then);
}

/** Windows only lets some users create links, and then the tests about links cannot run. */
const canLink = ((): boolean => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'clara-link-'));
  try {
    fs.symlinkSync(join(dir, 'target'), join(dir, 'link'));
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();

afterEach(() => {
  vi.restoreAllMocks();
});

describe('disk storage', () => {
  it('reads a folder that is not there as an empty board and creates it on the first commit', async () => {
    const { dir, storage } = board();
    expect(storage.kind).toBe('disk');
    expect(storage.dir).toBe(dir);
    expect(await storage.read('a.md')).toBeNull();
    expect(await storage.list('')).toEqual([]);
    expect(await storage.version()).toBe('0');
    expect(await storage.commit([], 'nothing')).toEqual({ version: '0' });
    expect(fs.existsSync(dir)).toBe(false);

    const { version } = await storage.commit([write('tickets/GEN-1.md', 'one\n')], 'first');
    expect(version).toMatch(/^1-[0-9a-f]{8}$/);
    expect(fs.readFileSync(join(dir, 'tickets', 'GEN-1.md'), 'utf8')).toBe('one\n');
  });

  it('turns a relative folder into an absolute one', () => {
    const dir = join(tempDir('clara-disk-'), '.clara');
    expect(diskStorage(relative(process.cwd(), dir)).dir).toBe(dir);
  });

  it('keeps a tag while a file is untouched and changes it after an edit of the same length', async () => {
    const { dir, storage } = board();
    await storage.commit([write('a.md', 'one')], 'add');
    const first = (await storage.read('a.md'))?.tag as string;
    expect((await storage.read('a.md'))?.tag).toBe(first);
    expect(await diskStorage(dir).list('')).toEqual([{ path: 'a.md', tag: first }]);

    // An editor saves over the file: same name, same length, same inode.
    const file = join(dir, 'a.md');
    const before = fs.statSync(file, { bigint: true }).mtimeNs;
    do {
      // A file system with a coarse clock needs a moment before the time can differ.
      await sleep(20);
      fs.writeFileSync(file, 'two');
    } while (fs.statSync(file, { bigint: true }).mtimeNs === before);

    const second = await storage.read('a.md');
    expect(second?.content).toBe('two');
    expect(second?.tag).not.toBe(first);
    const edit = (ifTag: string | undefined): Promise<unknown> =>
      storage.commit([{ type: 'write', path: 'a.md', content: 'three', ifTag }], 'edit');
    expect(await codeOf(() => edit(first))).toBe('CONFLICT');
    await edit(second?.tag as string);
    expect(await textOf(storage, 'a.md')).toBe('three');
  });

  it('changes a tag when an edit of the same length sets the modification time back', async () => {
    // Some tools keep a file's old modification time when they rewrite it. The change time
    // cannot be set back, so the tag still moves, and no cache serves the old text (D-042).
    const { dir, storage } = board();
    await storage.commit([write('a.md', 'one')], 'add');
    const file = join(dir, 'a.md');
    // On a whole second, which a tool can put back exactly.
    const kept = new Date('2026-11-01T09:00:00Z');
    fs.utimesSync(file, kept, kept);
    const before = fs.statSync(file, { bigint: true });
    const first = (await storage.read('a.md'))?.tag as string;
    do {
      await sleep(20);
      fs.writeFileSync(file, 'two');
      fs.utimesSync(file, kept, kept);
    } while (fs.statSync(file, { bigint: true }).ctimeNs === before.ctimeNs);
    expect(fs.statSync(file, { bigint: true }).mtimeNs).toBe(before.mtimeNs);
    expect(fs.statSync(file).size).toBe(Number(before.size));

    const second = await storage.read('a.md');
    expect(second?.content).toBe('two');
    expect(second?.tag).not.toBe(first);
  });

  it('tells from a tag when the file last changed, by the change time', async () => {
    const { dir, storage } = board();
    await storage.commit([write('a.md', 'one')], 'add');
    const file = join(dir, 'a.md');
    const anHourAgo = new Date(Date.now() - 3_600_000);
    fs.utimesSync(file, anHourAgo, anHourAgo);
    const tag = (await storage.read('a.md'))?.tag as string;
    const ctime = fs.statSync(file, { bigint: true }).ctimeNs;
    expect(diskTagTime(tag)).toBe(Number(ctime / 1_000_000n));
    // Setting the modification time back an hour does not make the file look settled.
    expect(diskTagTime(tag)).toBeGreaterThan(Date.now() - 60_000);
    expect((await storage.list(''))[0]?.tag).toBe(tag);
  });

  it('tells no time from a tag it did not make', () => {
    for (const tag of [
      '',
      '3',
      '3-abc-1',
      '3-abc-def-1-2',
      '3-ABC-def-1',
      '3--def-1',
      'a-b-c-d!',
    ]) {
      expect(diskTagTime(tag), tag).toBeUndefined();
    }
    expect(diskTagTime('3-0-0-1')).toBe(0);
    expect(diskTagTime(`3-0-${(1_700_000_000_123_456_789n).toString(36)}-1`)).toBe(
      1_700_000_000_123,
    );
  });

  it('reads text as the memory adapter does, without a byte order mark', async () => {
    const { storage } = board();
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x61]);
    await storage.commit([{ type: 'write', path: 'a.md', content: bytes }], 'add');
    expect(await textOf(storage, 'a.md')).toBe('a');
    expect(await storage.readBytes('a.md')).toEqual(bytes);
  });

  it('lists nothing from the private folders, however they are spelled', async () => {
    const { dir, storage } = board();
    await storage.commit([write('tickets/GEN-1.md'), write('config.json')], 'seed');
    await diskLocalStore(dir).set('undo/0001.json', '{}');
    for (const name of ['.cache/index.json', '.git/config', '.Git/HEAD', '.LOCAL/plan.json']) {
      fs.mkdirSync(dirname(join(dir, name)), { recursive: true });
      fs.writeFileSync(join(dir, name), 'private');
    }
    expect(await pathsOf(storage)).toEqual(['config.json', 'tickets/GEN-1.md']);
    // A prefix names a folder. A file is not listed under its own name.
    expect(await storage.list('config.json')).toEqual([]);
  });

  it.skipIf(!canLink)('never follows a symbolic link', async () => {
    const { dir, storage } = board();
    const outside = tempDir('clara-outside-');
    fs.writeFileSync(join(outside, 'secret.md'), 'secret');
    await storage.commit([write('tickets/GEN-1.md')], 'seed');
    fs.symlinkSync(join(outside, 'secret.md'), join(dir, 'tickets', 'link.md'));
    fs.symlinkSync(outside, join(dir, 'linked'), 'dir');

    expect(await pathsOf(storage)).toEqual(['tickets/GEN-1.md']);
    expect(await storage.list('tickets')).toHaveLength(1);
    expect(await codeOf(() => storage.list('linked'))).toBe('INVALID_PATH');
    for (const path of ['tickets/link.md', 'linked/secret.md', 'linked/new.md']) {
      expect(await codeOf(() => storage.read(path))).toBe('INVALID_PATH');
      expect(await codeOf(() => storage.readBytes(path))).toBe('INVALID_PATH');
      for (const change of [
        write(path, 'changed'),
        { type: 'append', path, content: 'changed' },
        { type: 'delete', path },
      ] satisfies Change[]) {
        expect(await codeOf(() => storage.commit([change], 'through a link'))).toBe('INVALID_PATH');
      }
    }
    expect(fs.readdirSync(outside)).toEqual(['secret.md']);
    expect(fs.readFileSync(join(outside, 'secret.md'), 'utf8')).toBe('secret');
  });

  it.skipIf(!canLink)(
    'looks at each folder once per read of the board, and again after',
    async () => {
      const { dir, storage } = board();
      const outside = tempDir('clara-outside-');
      fs.writeFileSync(join(outside, 'GEN-3.md'), 'secret');
      await storage.commit(
        [write('tickets/GEN-1.md', 'one'), write('tickets/GEN-2.md', 'two')],
        'seed',
      );
      // Let the commit's own looks pass, so only the reads below count.
      await new Promise((resolve) => setImmediate(resolve));
      const looked: string[] = [];
      intercept('lstatSync', (call, path) => {
        looked.push(relative(dir, String(path)));
        return call();
      });
      // A board load reads every ticket in one go.
      const paths = ['tickets/GEN-1.md', 'tickets/GEN-2.md'];
      const texts = await Promise.all(paths.map((path) => textOf(storage, path)));
      expect(texts).toEqual(['one', 'two']);
      expect(looked.filter((path) => path === 'tickets')).toHaveLength(1);
      expect(looked.filter((path) => path === '')).toHaveLength(1);

      // Then something swaps the folder for a link, as a `git pull` could between commands.
      fs.renameSync(join(dir, 'tickets'), join(dir, 'old'));
      fs.symlinkSync(outside, join(dir, 'tickets'), 'dir');
      await new Promise((resolve) => setImmediate(resolve));
      expect(await codeOf(() => storage.read('tickets/GEN-3.md'))).toBe('INVALID_PATH');
    },
  );

  it.skipIf(!canLink)('refuses a private folder that is a link to somewhere else', async () => {
    const dir = tempDir('clara-disk-');
    const outside = tempDir('clara-outside-');
    fs.symlinkSync(outside, join(dir, '.local'), 'dir');
    const storage = diskStorage(dir);
    const store = diskLocalStore(dir);

    expect(await codeOf(() => storage.commit([write('a.md')], 'add'))).toBe('INVALID_PATH');
    expect(await codeOf(() => storage.version())).toBe('INVALID_PATH');
    expect(await codeOf(() => store.set('plan.json', '{}'))).toBe('INVALID_PATH');
    expect(await codeOf(() => store.get('plan.json'))).toBe('INVALID_PATH');
    expect(await codeOf(() => store.keys(''))).toBe('INVALID_PATH');
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(await storage.list('')).toEqual([]);
  });

  it.skipIf(!canLink)('refuses a board folder that is itself a link', async () => {
    const root = tempDir('clara-disk-');
    const outside = join(root, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(join(outside, 'a.md'), 'outside');
    // What a cloned repo can hold: a `.clara` that points somewhere else.
    const dir = join(root, 'repo', '.clara');
    fs.mkdirSync(dirname(dir));
    fs.symlinkSync(join('..', 'outside'), dir, 'dir');
    const storage = diskStorage(dir);
    const store = diskLocalStore(dir);

    for (const run of [
      () => storage.commit([write('tickets/GEN-1.md')], 'add'),
      () => storage.commit([], 'nothing'),
      () => storage.version(),
      () => storage.read('a.md'),
      () => storage.readBytes('a.md'),
      () => storage.list(''),
      () => storage.list('tickets'),
      () => store.set('plan.json', '{}'),
      () => store.get('plan.json'),
      () => store.keys(''),
    ]) {
      const error = await failure(run);
      expect(error.code).toBe('INVALID_PATH');
      expect(error.message).toContain(dir);
      expect(error.message).toContain('symbolic link');
      expect(error.hint).toContain('real .clara folder');
    }
    expect(fs.readdirSync(outside)).toEqual(['a.md']);
    expect(fs.readFileSync(join(outside, 'a.md'), 'utf8')).toBe('outside');
  });

  it.skipIf(!canLink)('works in a real board folder below a folder that is a link', async () => {
    // As on macOS, where /tmp is a link to /private/tmp.
    const root = tempDir('clara-disk-');
    fs.mkdirSync(join(root, 'real'));
    fs.symlinkSync(join(root, 'real'), join(root, 'linked'), 'dir');
    const storage = diskStorage(join(root, 'linked', '.clara'));
    await storage.commit([write('a.md', 'a')], 'add');
    expect(await textOf(storage, 'a.md')).toBe('a');
    expect(fs.readFileSync(join(root, 'real', '.clara', 'a.md'), 'utf8')).toBe('a');
  });

  it('leaves out a file that is removed while the folder is listed', async () => {
    const { dir, storage } = board();
    await storage.commit([write('a.md'), write('b.md')], 'seed');
    const gone = join(dir, 'a.md');
    intercept('lstatSync', (call, path) => (path === gone ? undefined : call()));
    expect(await pathsOf(storage)).toEqual(['b.md']);
  });

  it('removes the folders that a delete leaves empty', async () => {
    const { dir, storage } = board();
    await storage.commit([write('a/b/c.md'), write('a/keep.md')], 'seed');

    await storage.commit([{ type: 'delete', path: 'a/b/c.md' }], 'remove');
    expect(fs.existsSync(join(dir, 'a', 'b'))).toBe(false);
    expect(fs.existsSync(join(dir, 'a', 'keep.md'))).toBe(true);

    await storage.commit(
      [
        { type: 'delete', path: 'a/keep.md' },
        { type: 'delete', path: 'never/was/here.md' },
      ],
      'remove',
    );
    expect(fs.readdirSync(dir)).toEqual(['.local']);
  });

  it('flushes what it writes to the disk, unless told not to', async () => {
    const flushes = vi.spyOn(fs, 'fsyncSync');
    const changes: Change[] = [
      write('a.md'),
      { type: 'append', path: 'log.jsonl', content: 'x\n' },
    ];

    await board().storage.commit(changes, 'safe');
    // The journal, the two files and the version.
    expect(flushes).toHaveBeenCalledTimes(4);

    flushes.mockClear();
    const fast = board({ fsync: false }).storage;
    await fast.commit(changes, 'fast');
    expect(flushes).not.toHaveBeenCalled();
    expect(await textOf(fast, 'log.jsonl')).toBe('x\n');
  });

  it('starts a new line when it appends to a file saved without its last newline', async () => {
    const { dir, storage } = board();
    const append = (content: string): Change => ({
      type: 'append',
      path: 'activity/2026-11.jsonl',
      content,
    });
    await storage.commit([append('{"n":1}\n')], 'one');
    // An editor saves the log and drops its final newline.
    const file = join(dir, 'activity', '2026-11.jsonl');
    fs.writeFileSync(file, '{"n":1}');
    await storage.commit([append('{"n":2}\n')], 'two');
    await storage.commit([append('{"n":3}\n')], 'three');
    expect(fs.readFileSync(file, 'utf8')).toBe('{"n":1}\n{"n":2}\n{"n":3}\n');
  });
});

describe('disk storage when the file system says no', () => {
  it('reports a board folder that is really a file', async () => {
    const file = join(tempDir('clara-disk-'), 'board');
    fs.writeFileSync(file, 'not a folder');
    const storage = diskStorage(file);
    for (const run of [() => storage.commit([write('a.md')], 'add'), () => storage.list('')]) {
      const error = await failure(run);
      expect(error.code).toBe('STORAGE_ERROR');
      expect(error.hint).toContain('ordinary folder');
    }
    expect(fs.readFileSync(file, 'utf8')).toBe('not a folder');
  });

  it('refuses to write below a file or onto a folder, and changes nothing', async () => {
    const { storage } = board();
    await storage.commit([write('a.md', 'a'), write('tickets/GEN-1.md', 'one')], 'seed');
    const version = await storage.version();

    const refused: Change[] = [
      write('a.md/below.md'),
      { type: 'append', path: 'a.md/below.md', content: 'x' },
      write('tickets'),
      { type: 'append', path: 'tickets', content: 'x' },
      { type: 'delete', path: 'tickets' },
    ];
    for (const change of refused) {
      const error = await failure(() => storage.commit([write('new.md'), change], 'refused'));
      expect(error.code).toBe('STORAGE_ERROR');
      expect(error.message).toContain(`"${change.path}"`);
      expect(error.hint).not.toBe('');
    }
    expect(await codeOf(() => storage.read('tickets'))).toBe('STORAGE_ERROR');
    expect(await codeOf(() => storage.readBytes('tickets'))).toBe('STORAGE_ERROR');
    expect(await storage.version()).toBe(version);
    expect(await pathsOf(storage)).toEqual(['a.md', 'tickets/GEN-1.md']);

    // Nothing can be below a file, so there is nothing to read or to delete there.
    expect(await storage.read('a.md/below.md')).toBeNull();
    await storage.commit([{ type: 'delete', path: 'a.md/below.md' }], 'nothing to do');
    expect(await textOf(storage, 'a.md')).toBe('a');
  });

  it.each([
    ['ENOSPC', 'disk is full'],
    ['EROFS', 'read-only'],
    ['EACCES', 'may read and write'],
    ['EPERM', 'may read and write'],
    ['EIO', 'clara doctor'],
  ])('explains a write that fails with %s', async (code, hint) => {
    const { storage, tmp, lock } = board();
    await storage.commit([write('a.md', 'old')], 'seed');
    const version = await storage.version();
    let failing = true;
    intercept('openSync', (call, path) => {
      if (failing && String(path).startsWith(tmp)) throw errno(code);
      return call();
    });

    const error = await failure(() => storage.commit([write('a.md', 'new')], 'edit'));
    expect(error.code).toBe('STORAGE_ERROR');
    expect(error.message).toContain(code);
    expect(error.hint).toContain(hint);

    // It failed before the journal was written: nothing changed and the lock is free again.
    failing = false;
    expect(fs.existsSync(lock)).toBe(false);
    expect(await storage.version()).toBe(version);
    expect(await textOf(storage, 'a.md')).toBe('old');
  });

  it('finishes a commit that failed half way the next time the board is used', async () => {
    const { storage, journal } = board();
    await storage.commit([write('a.md', 'old')], 'seed');
    let failed = false;
    intercept('renameSync', (call, _from, to) => {
      if (failed || !String(to).endsWith('b.md')) return call();
      failed = true;
      throw errno('EIO');
    });

    const error = await failure(() =>
      storage.commit([write('a.md', 'new'), write('b.md', 'b')], 'edit'),
    );
    expect(error.code).toBe('STORAGE_ERROR');
    // The journal was written, so the commit stands: it is completed, never undone.
    expect(fs.existsSync(journal)).toBe(true);
    expect(counter(await storage.version())).toBe(2);
    expect(await textOf(storage, 'a.md')).toBe('new');
    expect(await textOf(storage, 'b.md')).toBe('b');
    expect(fs.existsSync(journal)).toBe(false);
  });

  it('treats a file that vanishes just before it is opened as missing', async () => {
    const { dir, storage } = board();
    await storage.commit([write('a.md')], 'seed');
    const file = join(dir, 'a.md');
    intercept('openSync', (call, path, flags) => {
      if (path === file && flags === 'r') throw errno('ENOENT');
      return call();
    });
    expect(await storage.read('a.md')).toBeNull();
    expect(await storage.readBytes('a.md')).toBeNull();
  });

  it('explains a file that may not be read', async () => {
    const { dir, storage } = board();
    await storage.commit([write('a.md')], 'seed');
    const file = join(dir, 'a.md');
    intercept('openSync', (call, path, flags) => {
      if (path === file && flags === 'r') throw errno('EACCES');
      return call();
    });
    const error = await failure(() => storage.read('a.md'));
    expect(error.code).toBe('STORAGE_ERROR');
    expect(error.message).toContain('"a.md"');
    expect(error.hint).toContain('may read and write');
  });

  it('reads a file again when it changes during the read', async () => {
    const { dir, storage } = board();
    await storage.commit([write('log.jsonl', 'one\n')], 'seed');
    const file = join(dir, 'log.jsonl');
    let appends = 1;
    intercept('readSync', (call) => {
      // Another process appends between the two looks the adapter takes at the file.
      if (appends > 0) {
        appends -= 1;
        fs.appendFileSync(file, 'two\n');
      }
      return call();
    });

    const read = await storage.read('log.jsonl');
    expect(read?.content).toBe('one\ntwo\n');
    expect(await storage.list('')).toEqual([{ path: 'log.jsonl', tag: read?.tag }]);

    appends = Number.POSITIVE_INFINITY;
    const error = await failure(() => storage.read('log.jsonl'));
    expect(error.code).toBe('STORAGE_ERROR');
    expect(error.message).toContain('kept changing');
  });
});

describe('the lock of the disk adapter', () => {
  it('takes over the lock of a process that has ended', async () => {
    const { storage, lock } = board();
    lockAs(lock, { pid: deadPid() });
    const { version } = await storage.commit([write('a.md')], 'add');
    expect(counter(version)).toBe(1);
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('never takes over the lock of a living process on this machine because of its age', async () => {
    // The machine has run for a day, so every lock below was written after it started.
    vi.spyOn(os, 'uptime').mockReturnValue(86_400);
    // A slow commit: a laptop asleep in the middle of it, or a migration of thousands of files.
    const { storage, lock } = board({ lockTimeoutMs: 80 });
    const held = lockAs(lock, { at: Date.now() - 31_000 });
    expect(await codeOf(() => storage.commit([write('a.md')], 'add'))).toBe('LOCKED');
    expect(fs.readFileSync(lock, 'utf8')).toBe(held);
    expect(await storage.list('')).toEqual([]);

    // staleLockMs is for locks from other machines only.
    const impatient = board({ staleLockMs: 10, lockTimeoutMs: 80 });
    lockAs(impatient.lock, { at: Date.now() - 1_000 });
    expect(await codeOf(() => impatient.storage.commit([write('a.md')], 'add'))).toBe('LOCKED');
  });

  it('takes over a lock written before this machine last started', async () => {
    // The machine started 5 seconds ago, so the process with that id now is another one.
    vi.spyOn(os, 'uptime').mockReturnValue(5);
    const { storage, lock } = board({ lockTimeoutMs: 200 });
    lockAs(lock, { at: Date.now() - 20_000 });
    const { version } = await storage.commit([write('a.md')], 'add');
    expect(counter(version)).toBe(1);
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('fails with LOCKED when a living process keeps the lock', async () => {
    const { storage, lock } = board({ lockTimeoutMs: 120 });
    const held = lockAs(lock, {});
    const started = Date.now();

    const error = await failure(() => storage.commit([write('a.md')], 'add'));
    expect(error.code).toBe('LOCKED');
    expect(error.message).toContain(lock);
    expect(error.hint).toContain('try again');
    expect(Date.now() - started).toBeGreaterThanOrEqual(120);
    // The lock is not ours to remove, and nothing was written.
    expect(fs.readFileSync(lock, 'utf8')).toBe(held);
    expect(await storage.list('')).toEqual([]);
    expect(await storage.version()).toBe('0');

    fs.rmSync(lock);
    await storage.commit([write('a.md')], 'add');
    expect(await pathsOf(storage)).toEqual(['a.md']);
  });

  it('waits for a lock that is released in time', async () => {
    const { storage, lock } = board();
    lockAs(lock, {});
    const release = setTimeout(() => fs.rmSync(lock, { force: true }), 60);
    onTestFinished(() => clearTimeout(release));
    const { version } = await storage.commit([write('a.md')], 'add');
    expect(counter(version)).toBe(1);
  });

  it('leaves the lock of another machine alone until it is old', async () => {
    const fresh = board({ lockTimeoutMs: 80 });
    // Whether that process still runs cannot be known from here.
    lockAs(fresh.lock, { host: 'another-machine', pid: deadPid() });
    expect(await codeOf(() => fresh.storage.commit([write('a.md')], 'add'))).toBe('LOCKED');

    const old = board();
    lockAs(old.lock, { host: 'another-machine', at: Date.now() - 31_000 });
    await old.storage.commit([write('a.md')], 'add');
    expect(fs.existsSync(old.lock)).toBe(false);
  });

  it('does not take the lock of a process it may not ask about', async () => {
    const { storage, lock } = board({ lockTimeoutMs: 80 });
    lockAs(lock, {});
    // The process exists but belongs to another user, so signalling it is not allowed.
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw errno('EPERM');
    });
    expect(await codeOf(() => storage.commit([write('a.md')], 'add'))).toBe('LOCKED');
  });

  it.each(['', '{"pid":', 'null', '{}'])(
    'takes over a lock file that reads %j only once it is old',
    async (text) => {
      const { dir, storage, lock } = board({ lockTimeoutMs: 80 });
      lockAs(lock, text);
      // Its owner may still be writing it.
      expect(await codeOf(() => storage.commit([write('a.md')], 'add'))).toBe('LOCKED');

      age(lock, 5_000);
      // Taking over waits as a real commit does: on Windows a lock file just removed can stay
      // busy for longer than the 80 ms above while something else has it open.
      await diskStorage(dir).commit([write('a.md')], 'add');
      expect(fs.existsSync(lock)).toBe(false);
    },
  );

  it('lets only the holder of the steal marker remove a stale lock', async () => {
    const { dir, storage, lock, steal } = board({ lockTimeoutMs: 80 });
    const stale = lockAs(lock, { pid: deadPid() });
    // Another process is taking the lock over at this moment.
    fs.writeFileSync(steal, '');
    expect(await codeOf(() => storage.commit([write('a.md')], 'add'))).toBe('LOCKED');
    expect(fs.readFileSync(lock, 'utf8')).toBe(stale);
    expect(fs.existsSync(steal)).toBe(true);

    // A marker this old was left by a process that died while taking over.
    age(steal, 10_000);
    await diskStorage(dir).commit([write('a.md')], 'add');
    expect(fs.existsSync(steal)).toBe(false);
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('does not remove a lock that changed hands while it was judged', async () => {
    const { storage, lock, steal } = board({ lockTimeoutMs: 80 });
    lockAs(lock, { pid: deadPid() });
    let theirs = '';
    intercept('openSync', (call, path) => {
      // After the lock was found stale, another process takes it over and now holds it.
      if (path === steal) theirs = lockAs(lock, { nonce: 'the-new-holder' });
      return call();
    });

    expect(await codeOf(() => storage.commit([write('a.md')], 'add'))).toBe('LOCKED');
    expect(theirs).toContain('the-new-holder');
    expect(fs.readFileSync(lock, 'utf8')).toBe(theirs);
    expect(fs.existsSync(steal)).toBe(false);
  });

  it('tries again when the lock is gone by the time it is looked at', async () => {
    const { storage, lock } = board();
    let refusals = 0;
    intercept('openSync', (call, path) => {
      // Another process held the lock and released it a moment later.
      if (path !== lock || refusals > 0) return call();
      refusals += 1;
      throw errno('EEXIST');
    });
    await storage.commit([write('a.md')], 'add');
    expect(refusals).toBe(1);
    expect(await pathsOf(storage)).toEqual(['a.md']);
  });

  it('does not release a lock that was taken over during its commit', async () => {
    const { dir, lock } = board();
    let theirs = '';
    const slow = diskStorage(dir, {
      onStep: (step) => {
        if (step === 'journaled') theirs = lockAs(lock, { nonce: 'the-new-holder' });
      },
    });
    // The commit stops as soon as it sees that the lock is no longer its own.
    expect(await codeOf(() => slow.commit([write('a.md')], 'add'))).toBe('LOCKED');
    expect(theirs).toContain('the-new-holder');
    expect(fs.readFileSync(lock, 'utf8')).toBe(theirs);
    expect(fs.existsSync(join(dir, 'a.md'))).toBe(false);
  });

  it.each(['applied-one', 'applied-all'] as const)(
    'stops a commit whose lock was taken over at "%s" without writing the version',
    async (at) => {
      const { dir, lock, journal } = board();
      const seed = await diskStorage(dir).commit(
        [write('a.md', 'old a'), write('b.md', 'old b')],
        'seed',
      );
      const versionFile = join(dir, '.local', 'storage', 'version');
      const gone = deadPid();
      const slow = diskStorage(dir, {
        onStep: (step) => {
          // Another process judged the lock abandoned and took it, then died in its turn.
          if (step === at) lockAs(lock, { pid: gone, nonce: 'the-new-holder' });
        },
      });

      const error = await failure(() =>
        slow.commit([write('a.md', 'new a'), write('b.md', 'new b')], 'slow'),
      );
      expect(error.code).toBe('LOCKED');
      expect(error.message).toContain(lock);
      expect(error.hint).not.toBe('');
      // The version did not move, and the journal is left for whoever holds the lock now.
      expect(fs.readFileSync(versionFile, 'utf8')).toBe(seed.version);
      expect(fs.existsSync(journal)).toBe(true);
      expect(fs.readFileSync(join(dir, 'b.md'), 'utf8')).toBe(
        at === 'applied-one' ? 'old b' : 'new b',
      );
      expect(fs.readFileSync(lock, 'utf8')).toContain('the-new-holder');

      // The next holder finishes the commit, because no file changed in between.
      const next = diskStorage(dir);
      expect(counter(await next.version())).toBe(2);
      expect(await textOf(next, 'a.md')).toBe('new a');
      expect(await textOf(next, 'b.md')).toBe('new b');
      expect(fs.existsSync(journal)).toBe(false);
    },
  );

  it('clears the temporary files a dead process left behind', async () => {
    const { storage, tmp } = board();
    await storage.commit([write('a.md')], 'add');
    fs.writeFileSync(join(tmp, 'leftover'), 'half a file');
    fs.mkdirSync(join(tmp, 'folder', 'inside'), { recursive: true });
    await storage.commit([write('b.md')], 'add');
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('reports a lock file that cannot be created', async () => {
    onPlatform('linux');
    const { storage, lock } = board();
    intercept('openSync', (call, path) => {
      if (path === lock) throw errno('EACCES');
      return call();
    });
    const error = await failure(() => storage.commit([write('a.md')], 'add'));
    expect(error.code).toBe('STORAGE_ERROR');
    expect(error.hint).toContain('may read and write');
  });

  it('reports a steal marker that cannot be created', async () => {
    onPlatform('linux');
    const { storage, lock, steal } = board();
    const stale = lockAs(lock, { pid: deadPid() });
    intercept('openSync', (call, path) => {
      if (path === steal) throw errno('EROFS');
      return call();
    });
    const error = await failure(() => storage.commit([write('a.md')], 'add'));
    expect(error.code).toBe('STORAGE_ERROR');
    expect(error.hint).toContain('read-only');
    expect(fs.readFileSync(lock, 'utf8')).toBe(stale);
  });

  it('reports a lock that cannot be read instead of waiting for it', async () => {
    const { storage, lock } = board();
    // A folder stands where the lock file belongs, so nobody can say who holds it.
    fs.mkdirSync(lock, { recursive: true });
    const started = Date.now();
    const error = await failure(() => storage.commit([write('a.md')], 'add'));
    expect(error.code).toBe('STORAGE_ERROR');
    expect(error.hint).toContain('ordinary folder');
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(fs.statSync(lock).isDirectory()).toBe(true);
    expect(await storage.list('')).toEqual([]);
  });

  it('makes the local store wait for the same lock', async () => {
    const { dir, lock } = board();
    lockAs(lock, { pid: deadPid() });
    const store = diskLocalStore(dir);
    await store.set('plan.json', '{}');
    expect(fs.existsSync(lock)).toBe(false);
    expect(await store.get('plan.json')).toBe('{}');
  });
});

describe('the disk adapter where files can be busy, as on Windows', () => {
  it('tries a rename again while the file is busy', async () => {
    onPlatform('win32');
    const { storage } = board();
    const busy = ['EPERM', 'EBUSY', 'EACCES'];
    intercept('renameSync', (call) => {
      const code = busy.shift();
      if (code === undefined) return call();
      throw errno(code);
    });
    await storage.commit([write('a.md', 'a')], 'add');
    expect(busy).toEqual([]);
    expect(await textOf(storage, 'a.md')).toBe('a');
  });

  it('gives up on a file that stays busy', async () => {
    onPlatform('win32');
    const { storage } = board();
    let tries = 0;
    intercept('renameSync', () => {
      tries += 1;
      throw errno('EPERM');
    });
    const error = await failure(() => storage.commit([write('a.md')], 'add'));
    expect(error.code).toBe('STORAGE_ERROR');
    expect(error.hint).toContain('may read and write');
    expect(tries).toBe(6);
  });

  it('does not wait for a busy file on other systems, where the error means what it says', async () => {
    onPlatform('linux');
    const { storage } = board();
    let tries = 0;
    intercept('renameSync', () => {
      tries += 1;
      throw errno('EPERM');
    });
    expect(await codeOf(() => storage.commit([write('a.md')], 'add'))).toBe('STORAGE_ERROR');
    expect(tries).toBe(1);
  });

  it('waits when the lock or the steal marker is reported busy', async () => {
    onPlatform('win32');
    const { storage, lock, steal } = board();
    lockAs(lock, { pid: deadPid() });
    const pending = new Map([
      [steal, 'EBUSY'],
      [lock, 'EPERM'],
    ]);
    intercept('openSync', (call, path) => {
      const code = pending.get(String(path));
      // The lock is reported busy once its stale file is gone, as while Windows removes it.
      if (code === undefined || (path === lock && fs.existsSync(lock))) return call();
      pending.delete(String(path));
      throw errno(code);
    });

    await storage.commit([write('a.md')], 'add');
    expect(pending.size).toBe(0);
    expect(await pathsOf(storage)).toEqual(['a.md']);
  });

  it('waits when the lock cannot be read because its holder is removing it', async () => {
    onPlatform('win32');
    const { storage, lock } = board();
    lockAs(lock, { pid: process.pid });
    let refused = 0;
    intercept('readFileSync', (call, path) => {
      // Read once while another process holds it and removes it, as Windows reports that.
      if (path !== lock || refused > 0) return call();
      refused += 1;
      fs.rmSync(lock);
      throw errno('EPERM');
    });

    await storage.commit([write('a.md')], 'add');
    expect(refused).toBe(1);
    expect(fs.existsSync(lock)).toBe(false);
    expect(await pathsOf(storage)).toEqual(['a.md']);
  });

  it('does not judge a lock old while it cannot be looked at', async () => {
    onPlatform('win32');
    const { storage, lock } = board();
    // Not a lock Clara wrote, so only its age can say whether it is abandoned.
    lockAs(lock, 'not a lock');
    age(lock, 24 * 60 * 60 * 1000);
    let looked = 0;
    intercept('lstatSync', (call, path) => {
      if (path !== lock || looked > 0) return call();
      looked += 1;
      throw errno('EBUSY');
    });

    await storage.commit([write('a.md')], 'add');
    expect(looked).toBe(1);
    expect(await pathsOf(storage)).toEqual(['a.md']);
  });

  it('still reports a lock it may not read on other systems', async () => {
    onPlatform('linux');
    const { storage, lock } = board();
    lockAs(lock, { pid: process.pid });
    intercept('readFileSync', (call, path) => {
      if (path !== lock) return call();
      throw errno('EACCES');
    });
    expect(await codeOf(() => storage.commit([write('a.md')], 'add'))).toBe('STORAGE_ERROR');
  });
});

describe('a commit of the disk adapter that is cut short', () => {
  /** Every point after the journal is written, where a commit can stop and be finished later. */
  const STEPS = ['journaled', 'applied-one', 'applied-all', 'versioned'] as const;
  const SHOT = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
  const INTERRUPTED: Change[] = [
    write('tickets/GEN-2.md', 'new ticket\n'),
    { type: 'append', path: 'activity/log.jsonl', content: 'second\n' },
    { type: 'delete', path: 'tickets/GEN-1.md' },
    { type: 'write', path: 'attachments/shot.png', content: SHOT },
  ];

  /** A board at version 1 with a ticket and one line in the log. */
  async function seeded() {
    const made = board();
    const { version } = await made.storage.commit(
      [
        write('tickets/GEN-1.md', 'old ticket\n'),
        { type: 'append', path: 'activity/log.jsonl', content: 'first\n' },
      ],
      'seed',
    );
    return { ...made, version };
  }

  /** A handle whose commits fail at `step`, as if the power went out there. */
  function failingAt(dir: string, step: string): DiskStorage {
    return diskStorage(dir, {
      onStep: (reached) => {
        if (reached === step) throw new Error('power cut');
      },
    });
  }

  async function expectApplied(storage: Storage): Promise<void> {
    expect(await pathsOf(storage)).toEqual([
      'activity/log.jsonl',
      'attachments/shot.png',
      'tickets/GEN-2.md',
    ]);
    expect(await textOf(storage, 'tickets/GEN-2.md')).toBe('new ticket\n');
    expect(await textOf(storage, 'activity/log.jsonl')).toBe('first\nsecond\n');
    expect(await storage.readBytes('attachments/shot.png')).toEqual(SHOT);
  }

  it.each(['journaled', 'applied-one', 'applied-all', 'versioned'])(
    'is finished by the next handle after it stopped at "%s"',
    async (step) => {
      const { dir, journal, lock } = await seeded();
      const error = await failure(() => failingAt(dir, step).commit(INTERRUPTED, 'interrupted'));
      expect(error.code).toBe('STORAGE_ERROR');
      expect(error.message).toContain('power cut');
      const record = fs.readFileSync(journal, 'utf8');

      const fresh = diskStorage(dir);
      const version = await fresh.version();
      expect(counter(version)).toBe(2);
      await expectApplied(fresh);
      expect(fs.existsSync(journal)).toBe(false);
      expect(fs.existsSync(lock)).toBe(false);

      // Recovery can itself stop just before it removes the journal. Running it once more
      // gives the same board, with the appended line there once.
      fs.writeFileSync(journal, record);
      expect(await fresh.version()).toBe(version);
      await expectApplied(fresh);
      expect(fs.existsSync(journal)).toBe(false);
    },
  );

  it('leaves nothing behind when it stops before the journal', async () => {
    const { dir, journal, storage, version } = await seeded();
    const error = await failure(() => failingAt(dir, 'locked').commit(INTERRUPTED, 'interrupted'));
    expect(error.message).toContain('power cut');
    expect(fs.existsSync(journal)).toBe(false);
    expect(await storage.version()).toBe(version);
    expect(await pathsOf(storage)).toEqual(['activity/log.jsonl', 'tickets/GEN-1.md']);
    expect(await textOf(storage, 'activity/log.jsonl')).toBe('first\n');
  });

  it('is finished before the next commit is checked and applied', async () => {
    const { dir, version } = await seeded();
    await failure(() => failingAt(dir, 'applied-one').commit(INTERRUPTED, 'interrupted'));

    const fresh = diskStorage(dir);
    // The version read before the crash is out of date once the old commit is finished.
    expect(await codeOf(() => fresh.commit([write('late.md')], 'late', version))).toBe('CONFLICT');
    const next = await fresh.commit(
      [{ type: 'append', path: 'activity/log.jsonl', content: 'third\n' }],
      'next',
    );
    expect(counter(next.version)).toBe(3);
    expect(await textOf(fresh, 'activity/log.jsonl')).toBe('first\nsecond\nthird\n');
  });

  it.each([
    'not json',
    'null',
    '{}',
    '{"version":"2-abc"}',
    '{"version":"2-abc","changes":[null]}',
    '{"version":"2-abc","changes":[{"type":"write","path":"../escape.md","encoding":"utf8","content":"x"}]}',
    '{"version":"2-abc","changes":[{"type":"delete","path":".git/config"}]}',
  ])('refuses to work from the journal %j', async (text) => {
    const { dir, storage, journal, version } = await seeded();
    fs.writeFileSync(journal, text);

    for (const run of [() => storage.version(), () => storage.commit([write('a.md')], 'add')]) {
      const error = await failure(run);
      expect(error.code).toBe('STORAGE_ERROR');
      expect(error.message).toContain(journal);
      expect(error.hint).toContain('clara doctor');
    }
    // Files can still be read, and nothing was written, in the board or outside it.
    expect(await textOf(storage, 'tickets/GEN-1.md')).toBe('old ticket\n');
    expect(fs.existsSync(join(dir, '..', 'escape.md'))).toBe(false);

    fs.rmSync(journal);
    expect(await storage.version()).toBe(version);
  });

  it.each(STEPS)(
    'adds the missing newline exactly once when a commit that stopped at "%s" is finished',
    async (step) => {
      const { dir, journal } = await seeded();
      const log = join(dir, 'activity', 'log.jsonl');
      fs.writeFileSync(log, 'first');
      const changes: Change[] = [
        { type: 'append', path: 'activity/log.jsonl', content: 'second\n' },
        write('tickets/GEN-2.md', 'new ticket\n'),
      ];
      await failure(() => failingAt(dir, step).commit(changes, 'interrupted'));
      const record = fs.readFileSync(journal, 'utf8');

      expect(counter(await diskStorage(dir).version())).toBe(2);
      expect(fs.readFileSync(log, 'utf8')).toBe('first\nsecond\n');
      // Finishing it once more writes the very same bytes.
      fs.writeFileSync(journal, record);
      expect(counter(await diskStorage(dir).version())).toBe(2);
      expect(fs.readFileSync(log, 'utf8')).toBe('first\nsecond\n');
    },
  );

  /** A board at version 1 whose next commit can touch a file in every way there is. */
  async function busy() {
    const made = board();
    const { version } = await made.storage.commit(
      [
        write('tickets/GEN-1.md', 'old ticket\n'),
        write('docs/old.md', 'old doc\n'),
        { type: 'append', path: 'activity/log.jsonl', content: 'first\n' },
      ],
      'seed',
    );
    return { ...made, version };
  }

  /** Edits a file, creates one, appends to one, deletes one and deletes one that is missing. */
  const EVERY_KIND: Change[] = [
    write('tickets/GEN-1.md', 'edited ticket\n'),
    write('tickets/GEN-2.md', 'new ticket\n'),
    { type: 'append', path: 'activity/log.jsonl', content: 'second\n' },
    { type: 'delete', path: 'docs/old.md' },
    { type: 'delete', path: 'docs/never.md' },
  ];

  const FINISHED = {
    'activity/log.jsonl': 'first\nsecond\n',
    'tickets/GEN-1.md': 'edited ticket\n',
    'tickets/GEN-2.md': 'new ticket\n',
  };

  it.each(STEPS)(
    'finishes a commit that stopped at "%s" while every file is as it was or as the commit left it',
    async (step) => {
      const { dir, journal } = await busy();
      await failure(() => failingAt(dir, step).commit(EVERY_KIND, 'interrupted'));
      expect(fs.existsSync(journal)).toBe(true);

      expect(counter(await diskStorage(dir).version())).toBe(2);
      expect(filesIn(dir)).toEqual(FINISHED);
      expect(fs.existsSync(journal)).toBe(false);
    },
  );

  it('finishes an append that stopped part way through its text', async () => {
    const { dir } = await busy();
    await failure(() => failingAt(dir, 'applied-all').commit(EVERY_KIND, 'interrupted'));
    // Only the first bytes of the new line reached the disk.
    fs.truncateSync(join(dir, 'activity', 'log.jsonl'), 'first\nsec'.length);

    expect(counter(await diskStorage(dir).version())).toBe(2);
    expect(filesIn(dir)).toEqual(FINISHED);
  });

  const log = (dir: string): string => join(dir, 'activity', 'log.jsonl');
  const ticket = (dir: string, n: number): string => join(dir, 'tickets', `GEN-${n}.md`);

  it.each([
    // What `git pull` does to the log when teammates added events.
    [
      'lines were added to a log',
      'journaled',
      'activity/log.jsonl',
      (dir: string) => fs.appendFileSync(log(dir), 'theirs\n'),
    ],
    [
      'lines were added after the commit wrote its own',
      'applied-all',
      'activity/log.jsonl',
      (dir: string) => fs.appendFileSync(log(dir), 'theirs\n'),
    ],
    [
      'a log was rewritten',
      'journaled',
      'activity/log.jsonl',
      (dir: string) => fs.writeFileSync(log(dir), 'rewritten\nlog\n'),
    ],
    [
      'a log was emptied',
      'journaled',
      'activity/log.jsonl',
      (dir: string) => fs.writeFileSync(log(dir), ''),
    ],
    [
      'a file it writes was changed',
      'journaled',
      'tickets/GEN-1.md',
      (dir: string) => fs.writeFileSync(ticket(dir, 1), 'their ticket\n'),
    ],
    [
      'a file it writes was removed',
      'journaled',
      'tickets/GEN-1.md',
      (dir: string) => fs.rmSync(ticket(dir, 1)),
    ],
    [
      'a file it creates appeared',
      'journaled',
      'tickets/GEN-2.md',
      (dir: string) => fs.writeFileSync(ticket(dir, 2), 'their ticket\n'),
    ],
    [
      'a file it created was changed',
      'applied-all',
      'tickets/GEN-2.md',
      (dir: string) => fs.writeFileSync(ticket(dir, 2), 'their ticket\n'),
    ],
    [
      'a file it deletes was changed',
      'journaled',
      'docs/old.md',
      (dir: string) => fs.writeFileSync(join(dir, 'docs', 'old.md'), 'their doc\n'),
    ],
    [
      'a missing file it deletes appeared',
      'journaled',
      'docs/never.md',
      (dir: string) => fs.writeFileSync(join(dir, 'docs', 'never.md'), 'their doc\n'),
    ],
  ] as const)(
    'finishes nothing of a commit that stopped when %s since',
    async (_what, step, path, change) => {
      const { dir, journal, version } = await busy();
      await failure(() => failingAt(dir, step).commit(EVERY_KIND, 'interrupted'));
      change(dir);
      const changed = filesIn(dir);
      const storage = diskStorage(dir);

      for (const run of [
        () => storage.version(),
        () => storage.commit([write('late.md')], 'late'),
      ]) {
        const error = await failure(run);
        expect(error.code).toBe('STORAGE_ERROR');
        expect(error.message).toContain(journal);
        expect(error.message).toContain(`"${path}"`);
        for (const other of EVERY_KIND.filter((change) => change.path !== path)) {
          expect(error.message).not.toContain(`"${other.path}"`);
        }
        expect(error.hint).toContain('Look at those files');
        expect(error.hint).toContain('clara doctor');
      }
      // Nothing more was applied, and the record stays for a person to look at.
      expect(filesIn(dir)).toEqual(changed);
      expect(fs.existsSync(journal)).toBe(true);

      // Once the record is removed, as the hint says, the board can be used again.
      fs.rmSync(journal);
      expect(await storage.version()).toBe(version);
      await storage.commit([write('late.md')], 'late');
      expect(filesIn(dir)).toEqual({ ...changed, 'late.md': 'x' });
    },
  );
});

describe('watching a board on disk', () => {
  /** Replaces `fs.watch` with a watcher the test drives by hand. */
  function fakeWatch() {
    const watcher = Object.assign(new EventEmitter(), { close: vi.fn(), unref: vi.fn() });
    let report: (event: string, name: string | null) => void = () => {};
    intercept('watch', (_call, _dir, _options, listener) => {
      report = listener as typeof report;
      return watcher;
    });
    return { watcher, changed: (name: string | null) => report('change', name) };
  }

  function listen(storage: DiskStorage) {
    const events: StorageChangeEvent[] = [];
    const stop = (storage.watch as NonNullable<Storage['watch']>)((event) => {
      events.push(event);
    });
    onTestFinished(stop);
    return { events, stop };
  }

  it('reports the files of one commit together and nothing from the private folders', async () => {
    const { changed } = fakeWatch();
    const { events } = listen(board().storage);

    changed('tickets/GEN-1.md');
    changed(['tickets', 'GEN-2.md'].join(sep));
    changed(['.local', 'storage', 'lock'].join(sep));
    changed('.git/index');
    changed('.Cache/index.json');
    changed('tickets/GEN-1.md');
    await expect.poll(() => events.length).toBe(1);
    expect(events[0]).toEqual({ paths: ['tickets/GEN-1.md', 'tickets/GEN-2.md'] });

    // The lock and the journal come and go without the board changing.
    changed(['.local', 'storage', 'journal.json'].join(sep));
    await sleep(120);
    expect(events).toHaveLength(1);

    // Some systems do not say which file it was.
    changed(null);
    await expect.poll(() => events.length).toBe(2);
    expect(events[1]).toEqual({ paths: [] });
  });

  it('says nothing more once it is stopped', async () => {
    const { watcher, changed } = fakeWatch();
    const { events, stop } = listen(board().storage);
    changed('tickets/GEN-1.md');
    stop();
    await sleep(120);
    expect(events).toEqual([]);
    expect(watcher.close).toHaveBeenCalled();
  });

  it('still reports a commit the watcher missed', async () => {
    // macOS takes a moment to start a watcher, and says nothing of a commit made meanwhile.
    fakeWatch();
    const { storage } = board();
    const { events } = listen(storage);
    await storage.commit([write('a.md')], 'add');
    await expect.poll(() => events.length, { timeout: 3000 }).toBe(1);
    expect(events[0]).toEqual({ paths: [] });
    await sleep(1_100);
    expect(events).toHaveLength(1);
  });

  it('falls back to looking at the version file when the watcher fails', async () => {
    const { watcher } = fakeWatch();
    const { storage } = board();
    const { events, stop } = listen(storage);
    watcher.emit('error', new Error('too many open files'));
    expect(watcher.close).toHaveBeenCalled();

    // One round of looking finds nothing new.
    await sleep(600);
    expect(events).toEqual([]);

    await storage.commit([write('a.md')], 'add');
    await expect.poll(() => events.length, { timeout: 3000 }).toBe(1);
    expect(events[0]).toEqual({ paths: [] });

    stop();
    await storage.commit([write('b.md')], 'add');
    await sleep(650);
    expect(events).toHaveLength(1);
  });
});

describe('the disk local store', () => {
  const localStore = () => {
    const dir = join(tempDir('clara-disk-'), '.clara');
    return { dir, store: diskLocalStore(dir) };
  };

  it('keeps each key in a file under .local and tidies up after itself', async () => {
    const { dir, store } = localStore();
    await store.set('undo/0001.json', '{"n":1}');
    expect(fs.readFileSync(join(dir, '.local', 'undo', '0001.json'), 'utf8')).toBe('{"n":1}');
    expect(await diskStorage(dir).list('')).toEqual([]);

    await store.set('undo/0001.json', null);
    expect(fs.readdirSync(join(dir, '.local'))).toEqual(['storage']);
  });

  it.each(['storage', 'storage/lock', 'storage/tmp/x', 'Storage/version'])(
    'keeps the key %j for the adapter itself',
    async (key) => {
      const { dir, store } = localStore();
      await diskStorage(dir).commit([write('a.md')], 'add');

      expect(await codeOf(() => store.get(key))).toBe('INVALID_PATH');
      expect(await codeOf(() => store.set(key, 'x'))).toBe('INVALID_PATH');
      expect(await codeOf(() => store.set(key, null))).toBe('INVALID_PATH');
      expect(await codeOf(() => store.keys(key))).toBe('INVALID_PATH');

      // The adapter's own files never show up as keys, and a name that only starts alike is free.
      await store.set('storage.json', '{}');
      expect(await store.keys('')).toEqual(['storage.json']);
      expect(await diskStorage(dir).version()).toMatch(/^1-/);
    },
  );

  it('lists the keys of folders, and only names it would accept as keys', async () => {
    const { dir, store } = localStore();
    expect(await store.keys('')).toEqual([]);
    expect(await store.keys('undo')).toEqual([]);

    await store.set('plan.json', '{}');
    await store.set('undo/0001.json', '{}');
    fs.writeFileSync(join(dir, '.local', 'undo', ' leading-space.json'), '{}');
    expect(await store.keys('')).toEqual(['plan.json', 'undo/0001.json']);
    expect(await store.keys('plan.json')).toEqual([]);
    expect(await codeOf(() => store.keys('../tickets'))).toBe('INVALID_PATH');

    // A key cannot lie below another key's file.
    expect(await codeOf(() => store.set('plan.json/part', '{}'))).toBe('STORAGE_ERROR');
    expect(await store.get('plan.json/part')).toBeNull();
  });
});
