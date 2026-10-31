/**
 * The storage conformance suite (C4.2). Every adapter runs these same tests: memory, disk
 * and GitHub. An adapter that passes can sit under the whole of Clara.
 */
import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../library/errors.js';
import type { LocalStore, Storage } from '../../library/storage/types.js';

export interface StorageHarness {
  /** A fresh, empty board. */
  create(): Promise<Storage>;
  /**
   * A second, independent handle on the same board as `storage`, as another process would
   * have. Adapters that cannot be opened twice return the same handle.
   */
  reopen(storage: Storage): Promise<Storage>;
}

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ClaraError) return error.code;
    throw error;
  }
  return 'no error';
}

const UNSAFE_PATHS = [
  '',
  '/etc/passwd',
  '../outside.md',
  'tickets/../../outside.md',
  'tickets//GEN-1.md',
  './tickets/GEN-1.md',
  'tickets\\GEN-1.md',
  'tickets/GEN-1.md\0',
  'tickets/nul',
  'tickets/trailing.',
  'C:/Windows/system.ini',
  '.local/lock',
  '.cache/index.json',
  '.git/config',
];

export function storageConformance(name: string, harness: StorageHarness): void {
  describe(`storage conformance: ${name}`, () => {
    it('reads back what was written, as text and as bytes', async () => {
      const storage = await harness.create();
      await storage.commit(
        [{ type: 'write', path: 'tickets/GEN-1.md', content: 'héllo ✓\n' }],
        'add',
      );
      const file = await storage.read('tickets/GEN-1.md');
      expect(file?.content).toBe('héllo ✓\n');
      expect(file?.path).toBe('tickets/GEN-1.md');
      expect(typeof file?.tag).toBe('string');
      const bytes = await storage.readBytes('tickets/GEN-1.md');
      expect(new TextDecoder().decode(bytes as Uint8Array)).toBe('héllo ✓\n');
    });

    it('returns null for a file that does not exist', async () => {
      const storage = await harness.create();
      expect(await storage.read('tickets/GEN-404.md')).toBeNull();
      expect(await storage.readBytes('tickets/GEN-404.md')).toBeNull();
    });

    it('stores raw bytes untouched', async () => {
      const storage = await harness.create();
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x0a]);
      await storage.commit(
        [{ type: 'write', path: 'attachments/GEN-1/shot.png', content: png }],
        'attach',
      );
      expect(await storage.readBytes('attachments/GEN-1/shot.png')).toEqual(png);
    });

    it('lists every file under a folder, at any depth, sorted', async () => {
      const storage = await harness.create();
      await storage.commit(
        [
          { type: 'write', path: 'tickets/GEN-2.md', content: 'b' },
          { type: 'write', path: 'tickets/GEN-10.md', content: 'c' },
          { type: 'write', path: 'tickets/GEN-1.md', content: 'a' },
          { type: 'write', path: 'ticketsX/other.md', content: 'x' },
          { type: 'write', path: 'docs/decisions/0001.md', content: 'd' },
          { type: 'write', path: 'config.json', content: '{}' },
        ],
        'seed',
      );
      const paths = async (prefix: string) => (await storage.list(prefix)).map((e) => e.path);
      expect(await paths('tickets')).toEqual([
        'tickets/GEN-1.md',
        'tickets/GEN-10.md',
        'tickets/GEN-2.md',
      ]);
      expect(await paths('tickets/')).toEqual(await paths('tickets'));
      expect(await paths('docs')).toEqual(['docs/decisions/0001.md']);
      expect(await paths('nothing-here')).toEqual([]);
      expect(await paths('')).toEqual([
        'config.json',
        'docs/decisions/0001.md',
        'tickets/GEN-1.md',
        'tickets/GEN-10.md',
        'tickets/GEN-2.md',
        'ticketsX/other.md',
      ]);
    });

    it('gives list entries the same tag a read returns', async () => {
      const storage = await harness.create();
      await storage.commit([{ type: 'write', path: 'tickets/GEN-1.md', content: 'a' }], 'add');
      const [entry] = await storage.list('tickets');
      const file = await storage.read('tickets/GEN-1.md');
      expect(entry?.tag).toBe(file?.tag);
    });

    it('changes the tag when the content changes and keeps it when nothing does', async () => {
      const storage = await harness.create();
      await storage.commit([{ type: 'write', path: 'a.md', content: 'one' }], 'one');
      const first = await storage.read('a.md');
      expect((await storage.read('a.md'))?.tag).toBe(first?.tag);
      await storage.commit([{ type: 'write', path: 'a.md', content: 'two' }], 'two');
      expect((await storage.read('a.md'))?.tag).not.toBe(first?.tag);
    });

    it('moves the version on every commit and not on an empty one', async () => {
      const storage = await harness.create();
      const v0 = await storage.version();
      const { version: v1 } = await storage.commit(
        [{ type: 'write', path: 'a.md', content: 'a' }],
        'a',
      );
      expect(v1).not.toBe(v0);
      expect(await storage.version()).toBe(v1);
      const { version: same } = await storage.commit([], 'nothing');
      expect(same).toBe(v1);
      expect(await storage.version()).toBe(v1);
    });

    it('appends to a file and creates it when missing', async () => {
      const storage = await harness.create();
      await storage.commit(
        [{ type: 'append', path: 'activity/2026-11.jsonl', content: '{"n":1}\n' }],
        'one',
      );
      await storage.commit(
        [{ type: 'append', path: 'activity/2026-11.jsonl', content: '{"n":2}\n' }],
        'two',
      );
      expect((await storage.read('activity/2026-11.jsonl'))?.content).toBe('{"n":1}\n{"n":2}\n');
    });

    it('appends on a line of its own when the file does not end with a newline', async () => {
      const storage = await harness.create();
      // An editor saved one log without its final newline. The others end as they should.
      await storage.commit(
        [
          { type: 'write', path: 'activity/2026-11.jsonl', content: '{"n":1}' },
          { type: 'write', path: 'activity/2026-10.jsonl', content: '{"n":1}\r\n' },
          { type: 'write', path: 'activity/2026-09.jsonl', content: '' },
        ],
        'saved by hand',
      );
      await storage.commit(
        [
          { type: 'append', path: 'activity/2026-11.jsonl', content: '{"n":2}\n' },
          { type: 'append', path: 'activity/2026-10.jsonl', content: '{"n":2}\r\n' },
          { type: 'append', path: 'activity/2026-09.jsonl', content: '{"n":2}\n' },
        ],
        'two',
      );
      const text = async (path: string) => (await storage.read(path))?.content;
      expect(await text('activity/2026-11.jsonl')).toBe('{"n":1}\n{"n":2}\n');
      expect(await text('activity/2026-10.jsonl')).toBe('{"n":1}\r\n{"n":2}\r\n');
      expect(await text('activity/2026-09.jsonl')).toBe('{"n":2}\n');
    });

    it('deletes a file, and treats deleting a missing file as nothing to do', async () => {
      const storage = await harness.create();
      await storage.commit([{ type: 'write', path: 'a.md', content: 'a' }], 'a');
      await storage.commit(
        [
          { type: 'delete', path: 'a.md' },
          { type: 'delete', path: 'never-existed.md' },
        ],
        'remove',
      );
      expect(await storage.read('a.md')).toBeNull();
      expect(await storage.list('')).toEqual([]);
    });

    it('refuses a commit made against an old version', async () => {
      const storage = await harness.create();
      const v0 = await storage.version();
      await storage.commit([{ type: 'write', path: 'a.md', content: 'first' }], 'first', v0);
      const code = await codeOf(() =>
        storage.commit([{ type: 'write', path: 'a.md', content: 'second' }], 'second', v0),
      );
      expect(code).toBe('CONFLICT');
      expect((await storage.read('a.md'))?.content).toBe('first');
    });

    it('honours conditional writes and deletes', async () => {
      const storage = await harness.create();
      await storage.commit([{ type: 'write', path: 'a.md', content: 'one', ifTag: null }], 'new');
      const tag = (await storage.read('a.md'))?.tag as string;

      // "Only if it does not exist" fails now that it does.
      expect(
        await codeOf(() =>
          storage.commit([{ type: 'write', path: 'a.md', content: 'x', ifTag: null }], 'again'),
        ),
      ).toBe('CONFLICT');

      await storage.commit([{ type: 'write', path: 'a.md', content: 'two', ifTag: tag }], 'edit');

      // The old tag no longer matches, for writes and for deletes.
      expect(
        await codeOf(() =>
          storage.commit([{ type: 'write', path: 'a.md', content: 'x', ifTag: tag }], 'stale'),
        ),
      ).toBe('CONFLICT');
      expect(
        await codeOf(() => storage.commit([{ type: 'delete', path: 'a.md', ifTag: tag }], 'stale')),
      ).toBe('CONFLICT');
      // A conditional write to a file that is gone is a conflict too.
      expect(
        await codeOf(() =>
          storage.commit([{ type: 'write', path: 'gone.md', content: 'x', ifTag: tag }], 'gone'),
        ),
      ).toBe('CONFLICT');
      expect((await storage.read('a.md'))?.content).toBe('two');
    });

    it('applies all of a commit or none of it', async () => {
      const storage = await harness.create();
      await storage.commit([{ type: 'write', path: 'a.md', content: 'a' }], 'a');
      const before = await storage.version();
      const code = await codeOf(() =>
        storage.commit(
          [
            { type: 'write', path: 'b.md', content: 'b' },
            { type: 'append', path: 'activity/2026-11.jsonl', content: 'line\n' },
            { type: 'delete', path: 'a.md' },
            { type: 'write', path: 'c.md', content: 'c', ifTag: 'no-such-tag' },
          ],
          'mixed',
        ),
      );
      expect(code).toBe('CONFLICT');
      expect(await storage.version()).toBe(before);
      expect((await storage.list('')).map((entry) => entry.path)).toEqual(['a.md']);
    });

    it('refuses a commit that names the same file twice', async () => {
      const storage = await harness.create();
      const code = await codeOf(() =>
        storage.commit(
          [
            { type: 'write', path: 'a.md', content: 'a' },
            { type: 'delete', path: 'a.md' },
          ],
          'twice',
        ),
      );
      expect(code).toBe('INVALID_INPUT');
      expect(await storage.list('')).toEqual([]);
    });

    it.each(UNSAFE_PATHS)('refuses the unsafe path %j everywhere', async (path) => {
      const storage = await harness.create();
      expect(await codeOf(() => storage.read(path))).toBe('INVALID_PATH');
      expect(await codeOf(() => storage.readBytes(path))).toBe('INVALID_PATH');
      expect(
        await codeOf(() => storage.commit([{ type: 'write', path, content: 'x' }], 'bad')),
      ).toBe('INVALID_PATH');
      expect(
        await codeOf(() => storage.commit([{ type: 'append', path, content: 'x' }], 'bad')),
      ).toBe('INVALID_PATH');
      expect(await codeOf(() => storage.commit([{ type: 'delete', path }], 'bad'))).toBe(
        'INVALID_PATH',
      );
      if (path !== '') expect(await codeOf(() => storage.list(path))).toBe('INVALID_PATH');
      expect(await storage.list('')).toEqual([]);
    });

    it('lets exactly one of many racing commits from the same version win', async () => {
      const storage = await harness.create();
      const others = await Promise.all(Array.from({ length: 8 }, () => harness.reopen(storage)));
      const version = await storage.version();
      const results = await Promise.all(
        others.map((handle, index) =>
          codeOf(() =>
            handle.commit(
              [
                { type: 'write', path: 'tickets/GEN-1.md', content: `holder ${index}\n` },
                { type: 'append', path: 'activity/2026-11.jsonl', content: `claimed ${index}\n` },
              ],
              `claim ${index}`,
              version,
            ),
          ),
        ),
      );
      expect(results.filter((code) => code === 'no error')).toHaveLength(1);
      expect(results.filter((code) => code === 'CONFLICT')).toHaveLength(7);
      const winner = results.indexOf('no error');
      expect((await storage.read('tickets/GEN-1.md'))?.content).toBe(`holder ${winner}\n`);
      expect((await storage.read('activity/2026-11.jsonl'))?.content).toBe(`claimed ${winner}\n`);
    });

    it('shows a second handle what the first one committed', async () => {
      const storage = await harness.create();
      const other = await harness.reopen(storage);
      await storage.commit([{ type: 'write', path: 'a.md', content: 'a' }], 'a');
      expect((await other.read('a.md'))?.content).toBe('a');
      expect(await other.version()).toBe(await storage.version());
    });

    it('tells a watcher when the board changes', async () => {
      const storage = await harness.create();
      if (!storage.watch) return;
      let calls = 0;
      const stop = storage.watch(() => {
        calls += 1;
      });
      await storage.commit([{ type: 'write', path: 'a.md', content: 'a' }], 'a');
      await expect.poll(() => calls, { timeout: 5000 }).toBeGreaterThan(0);
      stop();
      const seen = calls;
      await storage.commit([{ type: 'write', path: 'b.md', content: 'b' }], 'b');
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(calls).toBe(seen);
    });
  });
}

export interface LocalStoreHarness {
  create(): Promise<LocalStore>;
}

export function localStoreConformance(name: string, harness: LocalStoreHarness): void {
  describe(`local store conformance: ${name}`, () => {
    it('gets, sets, lists and removes keys', async () => {
      const store = await harness.create();
      expect(await store.get('undo/0001.json')).toBeNull();
      await store.set('undo/0002.json', '{"n":2}');
      await store.set('undo/0001.json', '{"n":1}');
      await store.set('plan.json', '{}');
      expect(await store.get('undo/0001.json')).toBe('{"n":1}');
      expect(await store.keys('undo')).toEqual(['undo/0001.json', 'undo/0002.json']);
      expect(await store.keys('undo/')).toEqual(['undo/0001.json', 'undo/0002.json']);
      expect(await store.keys('')).toEqual(['plan.json', 'undo/0001.json', 'undo/0002.json']);
      await store.set('undo/0001.json', null);
      await store.set('never-set.json', null);
      expect(await store.get('undo/0001.json')).toBeNull();
      expect(await store.keys('undo')).toEqual(['undo/0002.json']);
    });

    it('adds to the end of a value, starting one when there is none', async () => {
      const store = await harness.create();
      await store.append('runs/01.log', 'one\n');
      await store.append('runs/01.log', 'two\n');
      expect(await store.get('runs/01.log')).toBe('one\ntwo\n');
      expect(await store.keys('runs')).toEqual(['runs/01.log']);
      await store.set('runs/01.log', null);
      await store.append('runs/01.log', 'again');
      expect(await store.get('runs/01.log')).toBe('again');
    });

    it('never mixes the text of appends made at once', async () => {
      const store = await harness.create();
      const lines = Array.from(
        { length: 40 },
        (_, n) => `${String(n).padStart(2, '0')}${'x'.repeat(500)}\n`,
      );
      await Promise.all(lines.map((line) => store.append('runs/02.log', line)));
      const text = (await store.get('runs/02.log')) as string;
      expect(text.split('\n').filter(Boolean).sort()).toEqual(lines.map((line) => line.trim()));
    });

    it('sets a value only when it is still the one expected', async () => {
      const store = await harness.create();
      expect(await store.swap('live/APP-1', null, 'run-a')).toBe(true);
      expect(await store.swap('live/APP-1', null, 'run-b')).toBe(false);
      expect(await store.get('live/APP-1')).toBe('run-a');
      expect(await store.swap('live/APP-1', 'run-b', 'run-c')).toBe(false);
      expect(await store.swap('live/APP-1', 'run-a', 'run-c')).toBe(true);
      expect(await store.swap('live/APP-1', 'run-a', null)).toBe(false);
      expect(await store.swap('live/APP-1', 'run-c', null)).toBe(true);
      expect(await store.get('live/APP-1')).toBeNull();
      expect(await store.swap('live/APP-1', 'run-c', null)).toBe(false);
    });

    it('lets one of many racing for a key have it', async () => {
      const store = await harness.create();
      const won = await Promise.all(
        Array.from({ length: 12 }, (_, n) => store.swap('live/APP-2', null, `run-${n}`)),
      );
      expect(won.filter(Boolean)).toHaveLength(1);
      expect(await store.get('live/APP-2')).toBe(`run-${won.indexOf(true)}`);
    });

    it.each(['', '../x', '/abs', 'a//b', 'a\\b', 'nul'])(
      'refuses the unsafe key %j',
      async (key) => {
        const store = await harness.create();
        expect(await codeOf(() => store.get(key))).toBe('INVALID_PATH');
        expect(await codeOf(() => store.set(key, 'x'))).toBe('INVALID_PATH');
        expect(await codeOf(() => store.append(key, 'x'))).toBe('INVALID_PATH');
        expect(await codeOf(() => store.swap(key, null, 'x'))).toBe('INVALID_PATH');
      },
    );
  });
}
