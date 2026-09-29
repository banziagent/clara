/**
 * Storage on disk (C4.2): the board is the `.clara` folder itself, one file per path.
 *
 * Several processes may use the same folder at once. A commit takes a lock file, writes a
 * journal of everything it is about to do, applies it, moves the version on and removes the
 * journal. A process that dies half way leaves the journal behind, and whoever takes the
 * lock next finishes that commit before doing anything else. So a commit is applied whole
 * or not at all, also across a crash.
 *
 * The adapter's own files live in `.local/storage/`, which the storage interface can never
 * address: `lock`, `lock.steal`, `journal.json`, `version` and `tmp/`.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers';
import { ClaraError, fail } from '../errors.js';
import { assertSafeKey, assertSafePath, assertSafePrefix, isSafePath } from './paths.js';
import type {
  Change,
  CommitResult,
  LocalStore,
  Storage,
  StorageChangeEvent,
  StorageEntry,
  StorageFile,
} from './types.js';

export interface DiskStorageOptions {
  /** fsync the journal and written files before a commit is reported done. Default true. */
  fsync?: boolean;
  /** How long to wait for another process's lock before failing with LOCKED. Default 10_000. */
  lockTimeoutMs?: number;
  /**
   * A lock older than this is treated as abandoned, even when a process with its id still
   * exists, because ids are reused after a restart. A lock whose process is gone is taken
   * over at once. Default 30_000.
   */
  staleLockMs?: number;
  /** @internal Test hook, called at named points inside commit. Throwing or exiting here simulates a crash. */
  onStep?: (step: 'locked' | 'journaled' | 'applied-one' | 'applied-all' | 'versioned') => void;
}

export interface DiskStorage extends Storage {
  /** The absolute path of the `.clara` folder. */
  readonly dir: string;
}

type Step = Parameters<NonNullable<DiskStorageOptions['onStep']>>[0];

/** One change as the journal keeps it: enough to apply it again after a crash. */
type JournalChange =
  | { type: 'write'; path: string; encoding: 'utf8' | 'base64'; content: string }
  | { type: 'delete'; path: string }
  /** `size` is the file's length before the append, so applying it twice adds the text once. */
  | { type: 'append'; path: string; content: string; size: number };

interface Journal {
  /** The version the board has once this commit is applied. */
  version: string;
  message: string;
  changes: JournalChange[];
}

/** What a lock file says about the process that holds it. */
interface LockOwner {
  pid: number;
  host: string;
  at: number;
}

/** A read is repeated this often when the file keeps changing underneath it. */
const READ_ATTEMPTS = 5;
/** How often a rename or removal is tried while Windows reports the file as busy. */
const BUSY_ATTEMPTS = 6;
/** A lock file with no readable owner is given this long to be completed. */
const UNREADABLE_LOCK_MS = 2_000;
/** A `lock.steal` marker older than this belongs to a process that died while stealing. */
const ABANDONED_STEAL_MS = 5_000;
const WATCH_DEBOUNCE_MS = 40;
/** How often the version file is looked at when the system cannot watch the folder. */
const WATCH_POLL_MS = 500;
/**
 * How often it is looked at while a watcher runs. A watcher can miss a change: macOS takes a
 * moment to start one, and a commit in that moment is never reported.
 */
const WATCH_SAFETY_MS = 1_000;
/** The first folder of a local key that belongs to the adapter itself. */
const RESERVED_KEY = /^storage(\/|$)/i;

const HINTS: Record<string, string> = {
  EACCES: 'Check that you may read and write the .clara folder, then try again.',
  EPERM: 'Check that you may read and write the .clara folder, then try again.',
  EROFS: 'The disk is read-only. Move the project to a disk that can be written to.',
  ENOSPC: 'The disk is full. Free some space, then try again.',
};
const DEFAULT_HINT =
  'Check that the .clara folder is an ordinary folder on a working disk, then try again. `clara doctor` checks the board.';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const WAIT = Symbol('wait');
const quiet = (): void => {};

function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

/** Turns anything the file system threw into an error that says what failed and what to do. */
function explain(what: string, error: unknown): ClaraError {
  if (error instanceof ClaraError) return error;
  return fail(
    'STORAGE_ERROR',
    `Could not ${what}: ${String(error)}`,
    HINTS[String(codeOf(error))] ?? DEFAULT_HINT,
  );
}

/** Runs one public method so that no raw Node error leaves it. */
async function guard<T>(what: string, run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw explain(what, error);
  }
}

function conflict(message: string): never {
  throw fail(
    'CONFLICT',
    message,
    'The board changed while this was running. Read it again and retry.',
  );
}

/** Size, modification time and inode: they change whenever the bytes of a file do. */
function tagOf(stat: fs.BigIntStats): string {
  return `${stat.size.toString(36)}-${stat.mtimeNs.toString(36)}-${stat.ino.toString(36)}`;
}

function lstat(full: string): fs.BigIntStats | undefined {
  return fs.lstatSync(full, { bigint: true, throwIfNoEntry: false });
}

function readText(full: string): string | undefined {
  try {
    return fs.readFileSync(full, 'utf8');
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return undefined;
    throw error;
  }
}

function olderThan(full: string, ms: number): boolean {
  const stat = fs.lstatSync(full, { throwIfNoEntry: false });
  return stat !== undefined && Date.now() - stat.mtimeMs > ms;
}

/** True when no process with this id exists on this machine. */
function isGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return codeOf(error) === 'ESRCH';
  }
}

/** The owner written in a lock file, or nothing while the file is empty or half written. */
function ownerOf(text: string): LockOwner | undefined {
  try {
    const value = JSON.parse(text) as LockOwner | null;
    if (typeof value?.at === 'number') return value;
  } catch {
    // Not JSON: the owner has not finished writing it, or never will.
  }
  return undefined;
}

/**
 * The journal in `text`, or nothing when it is not one this adapter could have written. The
 * file is read back from disk, where anything may have put it, so its paths are checked
 * like any other.
 */
function journalOf(text: string): Journal | undefined {
  try {
    const value = JSON.parse(text) as Journal;
    const safe = (change: JournalChange): boolean => isSafePath(change.path);
    if (typeof value.version === 'string' && value.changes.every(safe)) return value;
  } catch {
    // Not JSON, or not the shape of a journal.
  }
  return undefined;
}

/**
 * Windows reports a file that another process has open, or that is still being removed, as
 * a permission error for a moment.
 */
function isBusy(error: unknown): boolean {
  return (
    process.platform === 'win32' && ['EPERM', 'EBUSY', 'EACCES'].includes(String(codeOf(error)))
  );
}

/** Runs a rename or removal, trying again for a short while when Windows says the file is busy. */
function insist(run: () => void): void {
  for (let attempt = 1; ; attempt += 1) {
    try {
      run();
      return;
    } catch (error) {
      if (attempt === BUSY_ATTEMPTS || !isBusy(error)) throw error;
      // The caller holds the lock and may not await, so this wait blocks.
      Atomics.wait(sleeper, 0, 0, 10 * attempt);
    }
  }
}

function writeAll(fd: number, bytes: Uint8Array, position: number): void {
  let done = 0;
  while (done < bytes.length) {
    done += fs.writeSync(fd, bytes, done, bytes.length - done, position + done);
  }
}

/**
 * Looks at every part of `path` below `root` without following links. Returns what is at
 * the end, or nothing when it or a folder above it is missing. A symbolic link anywhere is
 * refused, so no path can lead out of the board. With `creating`, a file standing where a
 * folder is needed is an error instead of "missing".
 */
function find(root: string, path: string, creating: boolean): fs.BigIntStats | undefined {
  let full = root;
  let stat: fs.BigIntStats | undefined;
  for (const name of path.split('/')) {
    if (stat !== undefined && !stat.isDirectory()) {
      if (!creating) return undefined;
      throw fail(
        'STORAGE_ERROR',
        `"${path}" cannot be stored: ${full} is a file, not a folder.`,
        'Remove or rename that file, or use a different path.',
      );
    }
    full = join(full, name);
    stat = lstat(full);
    if (stat === undefined) return undefined;
    if (stat.isSymbolicLink()) {
      throw fail(
        'INVALID_PATH',
        `"${path}" passes through a symbolic link at ${full}.`,
        'Clara does not follow links inside the .clara folder. Replace the link with a real file or folder.',
      );
    }
  }
  return stat;
}

/** Like `find`, and also refuses a folder or a special file where a file is expected. */
function fileAt(root: string, path: string, creating: boolean): fs.BigIntStats | undefined {
  const stat = find(root, path, creating);
  if (stat !== undefined && !stat.isFile()) {
    throw fail(
      'STORAGE_ERROR',
      `"${path}" is not an ordinary file: ${join(root, path)} is a folder or a special file.`,
      'Remove or rename it, or use a different path.',
    );
  }
  return stat;
}

/**
 * The bytes of a file with the tag that describes exactly those bytes, or nothing when the
 * file does not exist. An append changes a file in place, so the file is checked before and
 * after reading and read again when it moved in between.
 */
function readFile(root: string, path: string): { bytes: Buffer; tag: string } | undefined {
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    if (fileAt(root, path, false) === undefined) return undefined;
    let fd: number;
    try {
      fd = fs.openSync(join(root, path), 'r');
    } catch (error) {
      // Deleted between the check above and here.
      if (codeOf(error) === 'ENOENT') return undefined;
      throw error;
    }
    try {
      const tag = tagOf(fs.fstatSync(fd, { bigint: true }));
      const bytes = fs.readFileSync(fd);
      if (tagOf(fs.fstatSync(fd, { bigint: true })) === tag) return { bytes, tag };
    } finally {
      fs.closeSync(fd);
    }
  }
  throw fail(
    'STORAGE_ERROR',
    `"${path}" kept changing while it was being read from ${join(root, path)}.`,
    'Something else is writing to that file. Try again in a moment.',
  );
}

function entriesOf(full: string): fs.Dirent[] {
  try {
    return fs.readdirSync(full, { withFileTypes: true });
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return [];
    throw error;
  }
}

/**
 * Every ordinary file under `folder`, at any depth, sorted by path. Links are skipped, and
 * so is anything `keep` turns down, together with all that lies under it.
 */
function tree(root: string, folder: string, keep: (path: string) => boolean): StorageEntry[] {
  const entries: StorageEntry[] = [];
  const pending = [folder];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    for (const child of entriesOf(join(root, next))) {
      const path = next === '' ? child.name : `${next}/${child.name}`;
      if (!keep(path)) continue;
      if (child.isDirectory()) {
        pending.push(path);
      } else if (child.isFile()) {
        const stat = lstat(join(root, path));
        // A file removed since the folder was read is simply not listed.
        if (stat !== undefined) entries.push({ path, tag: tagOf(stat) });
      }
    }
  }
  return entries.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Removes the folders above `path` that are now empty, stopping below `root`. */
function prune(root: string, path: string): void {
  const names = path.split('/');
  for (names.pop(); names.length > 0; names.pop()) {
    try {
      fs.rmdirSync(join(root, ...names));
    } catch {
      // Not empty, or already gone: nothing above it can be removed either.
      return;
    }
  }
}

/** The lock, the journal and the atomic file operations of one `.clara` folder. */
function open(folder: string, options: DiskStorageOptions) {
  const { fsync = true, lockTimeoutMs = 10_000, staleLockMs = 30_000 } = options;
  const dir = resolve(folder);
  const home = join(dir, '.local', 'storage');
  const lockPath = join(home, 'lock');
  const stealPath = join(home, 'lock.steal');
  const journalPath = join(home, 'journal.json');
  const versionPath = join(home, 'version');
  const tmpDir = join(home, 'tmp');
  const host = hostname();

  /** Replaces a file in one step: readers see the old bytes or the new ones, never a mix. */
  const put = (full: string, bytes: Uint8Array): void => {
    const temp = join(tmpDir, randomBytes(8).toString('hex'));
    const fd = fs.openSync(temp, 'wx');
    try {
      writeAll(fd, bytes, 0);
      if (fsync) fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.mkdirSync(dirname(full), { recursive: true });
    insist(() => fs.renameSync(temp, full));
  };

  /** Cuts the file back to the size it had before the append, then adds the bytes. */
  const append = (full: string, size: number, bytes: Uint8Array): void => {
    fs.mkdirSync(dirname(full), { recursive: true });
    const fd = fs.openSync(full, fs.constants.O_RDWR | fs.constants.O_CREAT);
    try {
      fs.ftruncateSync(fd, size);
      writeAll(fd, bytes, size);
      if (fsync) fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  };

  const remove = (path: string): void => {
    if (fileAt(dir, path, false) !== undefined) insist(() => fs.unlinkSync(join(dir, path)));
    prune(dir, path);
  };

  /** Read like a board file, so a private folder that is a link is refused here as well. */
  const readVersion = (): string =>
    readFile(dir, '.local/storage/version')?.bytes.toString().trim() || '0';

  const apply = (change: JournalChange): void => {
    const { path } = change;
    if (change.type === 'delete') {
      remove(path);
      return;
    }
    // Checked again here, because after a crash the board may not be as the commit found it.
    fileAt(dir, path, true);
    const full = join(dir, path);
    if (change.type === 'write') put(full, Buffer.from(change.content, change.encoding));
    else append(full, change.size, encoder.encode(change.content));
  };

  /** Everything after the journal is written. Running it again gives the same board. */
  const finish = (journal: Journal, step: (name: Step) => void): void => {
    journal.changes.forEach((change, index) => {
      apply(change);
      if (index === 0) step('applied-one');
    });
    step('applied-all');
    put(versionPath, encoder.encode(journal.version));
    step('versioned');
    fs.rmSync(journalPath, { force: true });
  };

  /** Finishes the commit of a process that died after writing its journal. */
  const recover = (): void => {
    const text = readText(journalPath);
    if (text === undefined) return;
    const journal = journalOf(text);
    if (journal === undefined) {
      throw fail(
        'STORAGE_ERROR',
        `The record of an unfinished commit at ${journalPath} cannot be read.`,
        'Remove that file, then run `clara doctor`: the commit it describes may be half applied.',
      );
    }
    finish(journal, quiet);
  };

  const isStale = (text: string): boolean => {
    const owner = ownerOf(text);
    if (owner === undefined) return olderThan(lockPath, UNREADABLE_LOCK_MS);
    return (owner.host === host && isGone(owner.pid)) || Date.now() - owner.at > staleLockMs;
  };

  /**
   * Removes the lock when its owner is gone. Two processes may both decide that, and the
   * second must not remove the lock the first one takes right after. So only the holder of
   * `lock.steal` may remove it, and only if it is still the lock that was judged.
   */
  const stealIfStale = (): void => {
    const seen = readText(lockPath);
    if (seen === undefined || !isStale(seen)) return;
    let fd: number;
    try {
      fd = fs.openSync(stealPath, 'wx');
    } catch (error) {
      if (codeOf(error) !== 'EEXIST' && !isBusy(error)) throw error;
      if (olderThan(stealPath, ABANDONED_STEAL_MS)) fs.rmSync(stealPath, { force: true });
      return;
    }
    try {
      fs.closeSync(fd);
      if (readText(lockPath) === seen) insist(() => fs.rmSync(lockPath, { force: true }));
    } finally {
      fs.rmSync(stealPath, { force: true });
    }
  };

  /** Returns the text written to the lock file, or nothing when someone else holds it. */
  const takeLock = (): string | undefined => {
    const mine = JSON.stringify({
      pid: process.pid,
      host,
      nonce: randomBytes(8).toString('hex'),
      at: Date.now(),
    });
    let fd: number;
    try {
      fd = fs.openSync(lockPath, 'wx');
    } catch (error) {
      if (codeOf(error) !== 'EEXIST' && !isBusy(error)) throw error;
      stealIfStale();
      return undefined;
    }
    try {
      fs.writeSync(fd, mine);
    } finally {
      fs.closeSync(fd);
    }
    return mine;
  };

  /** One try at the lock. Everything between taking and releasing it is synchronous. */
  const attempt = <T>(run: () => T): T | typeof WAIT => {
    const mine = takeLock();
    if (mine === undefined) return WAIT;
    try {
      // Temporary files only exist while the lock is held, so any found now are leftovers.
      for (const name of fs.readdirSync(tmpDir)) {
        fs.rmSync(join(tmpDir, name), { recursive: true, force: true });
      }
      recover();
      return run();
    } finally {
      // A lock that was taken over in the meantime belongs to someone else now.
      if (readText(lockPath) === mine) insist(() => fs.rmSync(lockPath, { force: true }));
    }
  };

  /**
   * Runs `run` while holding the lock, after finishing any commit a dead process left
   * behind. Waiting for the lock is the only asynchronous part.
   */
  const locked = async <T>(run: () => T): Promise<T> => {
    // The private folder must be a real folder inside the board, never a link to elsewhere.
    find(dir, '.local/storage/tmp', true);
    fs.mkdirSync(tmpDir, { recursive: true });
    const deadline = Date.now() + lockTimeoutMs;
    for (let pause = 2; ; pause = Math.min(pause * 2, 50)) {
      const result = attempt(run);
      if (result !== WAIT) return result;
      if (Date.now() >= deadline) {
        throw fail(
          'LOCKED',
          `Another Clara process holds the lock at ${lockPath} and did not release it within ${lockTimeoutMs} ms.`,
          'Wait for it to finish and try again. If no Clara process is running, delete that file.',
        );
      }
      // Jitter keeps waiting processes from all trying again at the same moment.
      const wait = pause * (0.5 + Math.random());
      await new Promise<void>((done) => {
        setTimeout(done, wait);
      });
    }
  };

  return { dir, journalPath, versionPath, put, remove, readVersion, finish, locked };
}

/**
 * Opens the board in the `.clara` folder `dir`. The folder may not exist yet: it then reads
 * as an empty board at version `0`, and the first commit creates it.
 */
export function diskStorage(dir: string, options: DiskStorageOptions = {}): DiskStorage {
  const disk = open(dir, options);
  const step = options.onStep ?? quiet;

  /** Checks one change against the board and turns it into its journal form. */
  const record = (change: Change): JournalChange => {
    const { path } = change;
    const stat = fileAt(disk.dir, path, change.type !== 'delete');
    if (change.type === 'append') {
      return { type: 'append', path, content: change.content, size: Number(stat?.size ?? 0) };
    }
    if (change.ifTag !== undefined && change.ifTag !== (stat ? tagOf(stat) : null)) {
      conflict(`"${path}" changed since it was read.`);
    }
    if (change.type === 'delete') return { type: 'delete', path };
    return typeof change.content === 'string'
      ? { type: 'write', path, encoding: 'utf8', content: change.content }
      : {
          type: 'write',
          path,
          encoding: 'base64',
          content: Buffer.from(change.content).toString('base64'),
        };
  };

  const version = async (): Promise<string> => {
    // A journal means a commit is half applied. Taking the lock waits for its writer, or
    // finishes the commit for a writer that died, so the version never describes half a commit.
    if (fs.existsSync(disk.journalPath)) await disk.locked(quiet);
    return disk.readVersion();
  };

  return {
    kind: 'disk',
    dir: disk.dir,

    read(path): Promise<StorageFile | null> {
      return guard(`read "${path}" in ${disk.dir}`, () => {
        const file = readFile(disk.dir, assertSafePath(path));
        return file ? { path, content: decoder.decode(file.bytes), tag: file.tag } : null;
      });
    },

    readBytes(path) {
      return guard(`read "${path}" in ${disk.dir}`, () => {
        const file = readFile(disk.dir, assertSafePath(path));
        return file ? new Uint8Array(file.bytes) : null;
      });
    },

    list(prefix): Promise<StorageEntry[]> {
      return guard(`list "${prefix}" in ${disk.dir}`, () => {
        const folder = assertSafePrefix(prefix);
        if (folder !== '' && !find(disk.dir, folder, false)?.isDirectory()) return [];
        // Only paths that `read` accepts are listed, which leaves out the private folders.
        return tree(disk.dir, folder, isSafePath);
      });
    },

    version() {
      return guard(`read the version of ${disk.dir}`, version);
    },

    commit(changes: Change[], message: string, expectedVersion?: string): Promise<CommitResult> {
      return guard(`commit to ${disk.dir}`, async () => {
        const seen = new Set<string>();
        for (const change of changes) {
          assertSafePath(change.path);
          if (seen.has(change.path)) {
            throw fail(
              'INVALID_INPUT',
              `The commit changes "${change.path}" more than once.`,
              'Merge the changes to one file into a single change.',
            );
          }
          seen.add(change.path);
        }
        if (changes.length === 0) return { version: await version() };

        return disk.locked(() => {
          step('locked');
          // Check everything first, so a refused commit changes nothing.
          const current = disk.readVersion();
          if (expectedVersion !== undefined && expectedVersion !== current) {
            conflict(`The board is at ${current}, not ${expectedVersion}.`);
          }
          const journal: Journal = {
            version: `${(Number.parseInt(current, 10) || 0) + 1}-${randomBytes(4).toString('hex')}`,
            message,
            changes: changes.map(record),
          };
          // From here on the commit happens, in this process or in the next one to take the lock.
          disk.put(disk.journalPath, encoder.encode(JSON.stringify(journal)));
          step('journaled');
          disk.finish(journal, step);
          return { version: journal.version };
        });
      });
    },

    watch(listener: (event: StorageChangeEvent) => void): () => void {
      const changed = new Set<string>();
      let watcher: fs.FSWatcher | undefined;
      let timer: NodeJS.Timeout | undefined;
      let poller: NodeJS.Timeout | undefined;

      const stamp = (): string => {
        try {
          return String(fs.lstatSync(disk.versionPath, { bigint: true }).mtimeNs);
        } catch (error) {
          return String(codeOf(error));
        }
      };
      /** Every commit rewrites the version file, so its time shows that something changed. */
      let last = stamp();
      const flush = (): void => {
        timer = undefined;
        last = stamp();
        const paths = [...changed];
        changed.clear();
        listener({ paths });
      };
      // One commit touches several files: wait a moment and report them together.
      const notify = (): void => {
        timer ??= setTimeout(flush, WATCH_DEBOUNCE_MS).unref();
      };
      const look = (): void => {
        if (timer === undefined && stamp() !== last) notify();
      };
      const poll = (every: number): void => {
        clearInterval(poller);
        poller = setInterval(look, every).unref();
      };

      try {
        watcher = fs.watch(disk.dir, { recursive: true }, (_event, name) => {
          if (name === null) {
            notify();
            return;
          }
          const path = name.split(sep).join('/');
          // The lock and the journal come and go inside `.local`; that is not a board change.
          if (!isSafePath(path)) return;
          changed.add(path);
          notify();
        });
        watcher.on('error', () => {
          watcher?.close();
          poll(WATCH_POLL_MS);
        });
        watcher.unref();
        poll(WATCH_SAFETY_MS);
      } catch {
        // The folder does not exist yet, or this platform cannot watch folders.
        poll(WATCH_POLL_MS);
      }

      return () => {
        watcher?.close();
        clearTimeout(timer);
        clearInterval(poller);
      };
    },
  };
}

/**
 * Machine-local state of the board in `dir`, one file per key under `.local/`. The folder
 * `.local/storage/` belongs to the disk adapter, so no key may start with `storage/`.
 */
export function diskLocalStore(dir: string): LocalStore {
  const disk = open(dir, {});
  const inLocal = (key: string): string => {
    assertSafeKey(key);
    if (RESERVED_KEY.test(key)) {
      throw fail(
        'INVALID_PATH',
        `"${key}" is not a valid local key: the folder "storage" is reserved for the disk adapter.`,
        'Use a different first folder, such as undo/0001.json.',
      );
    }
    return `.local/${key}`;
  };

  return {
    get(key) {
      return guard(`read the local key "${key}" in ${disk.dir}`, () => {
        const file = readFile(disk.dir, inLocal(key));
        return file ? decoder.decode(file.bytes) : null;
      });
    },

    set(key, value) {
      return guard(`write the local key "${key}" in ${disk.dir}`, () => {
        const path = inLocal(key);
        // Under the lock, because the temporary files and the pruning of empty folders
        // are shared with commits.
        return disk.locked(() => {
          if (value === null) {
            disk.remove(path);
            return;
          }
          fileAt(disk.dir, path, true);
          disk.put(join(disk.dir, path), encoder.encode(value));
        });
      });
    },

    keys(prefix) {
      return guard(`list the local keys under "${prefix}" in ${disk.dir}`, () => {
        const folder = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
        const start = folder === '' ? '.local' : inLocal(folder);
        if (!find(disk.dir, start, false)?.isDirectory()) return [];
        const keyOf = (path: string): string => path.slice('.local/'.length);
        const keep = (path: string): boolean =>
          isSafePath(`x/${keyOf(path)}`) && !RESERVED_KEY.test(keyOf(path));
        return tree(disk.dir, start, keep).map((entry) => keyOf(entry.path));
      });
    },
  };
}
