/**
 * Storage on disk (C4.2): the board is the `.clara` folder itself, one file per path.
 *
 * Several processes may use the same folder at once. A commit takes a lock file, writes a
 * journal of everything it is about to do, applies it, moves the version on and removes the
 * journal. A process that dies half way leaves the journal behind, and whoever takes the
 * lock next finishes that commit before doing anything else. So a commit is applied whole
 * or not at all, also across a crash. The journal also says how each file looked before the
 * commit, and a commit is only finished while no file it touches was changed by anything
 * else since, such as a `git pull`: finishing it then would undo that change.
 *
 * The adapter's own files live in `.local/storage/`, which the storage interface can never
 * address: `lock`, `lock.steal`, `journal.json`, `version` and `tmp/`.
 */
import fs from 'node:fs';
import os from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { clearInterval, clearTimeout, setImmediate, setInterval, setTimeout } from 'node:timers';
import { ClaraError, fail } from '../errors.js';
import { randomHex, sha256 } from '../node/crypto.js';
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
   * A lock written on another machine, through a shared folder, is treated as abandoned
   * once it is older than this, because this machine cannot ask whether that process still
   * runs. A lock written on this machine is never abandoned for its age, however slow its
   * commit: only once its process is gone, or when it was written before this machine last
   * started, since process ids are given out again after a restart. Default 30_000.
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

/**
 * One change as the journal keeps it: enough to apply it again after a crash, and to tell
 * whether that is still safe. `before` is the file's tag before the commit, or `null` when
 * it did not exist.
 */
type JournalChange =
  | {
      type: 'write';
      path: string;
      encoding: 'utf8' | 'base64';
      content: string;
      before: string | null;
    }
  | { type: 'delete'; path: string; before: string | null }
  /**
   * `size` is the file's length before the append, so applying it twice adds the text once,
   * and `hash` is the SHA-256 of those first `size` bytes. `content` already starts with the
   * newline the append adds to a file that did not end in one.
   */
  | { type: 'append'; path: string; content: string; size: number; hash: string };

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
/**
 * A lock counts as written before this machine last started only when it is older than the
 * start by this much, because `os.uptime()` counts whole seconds on some systems.
 */
const BOOT_SLACK_MS = 10_000;
/** At most this many changed files are named when an unfinished commit cannot be finished. */
const NAMED_FILES = 10;
const NEWLINE = 0x0a;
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

/**
 * Size, modification time, change time and inode: they change whenever the bytes of a file
 * do. A program can set a file's modification time back, but not its change time, which the
 * system sets to its own clock on every write, rename or change of mode; Git's index trusts
 * the same four.
 */
function tagOf(stat: fs.BigIntStats): string {
  return `${stat.size.toString(36)}-${stat.mtimeNs.toString(36)}-${stat.ctimeNs.toString(36)}-${stat.ino.toString(36)}`;
}

/**
 * When the file a tag of this adapter describes last changed by this machine's clock (its
 * change time), in milliseconds since 1970, or nothing for a tag this adapter did not make.
 */
export function diskTagTime(tag: string): number | undefined {
  const parts = tag.split('-');
  if (parts.length !== 4 || !parts.every((part) => /^[0-9a-z]{1,14}$/.test(part))) return undefined;
  // Nanoseconds since 1970 pass 2^53, so the digits are read as a bigint.
  let ns = 0n;
  for (const digit of parts[2] as string) ns = ns * 36n + BigInt(Number.parseInt(digit, 36));
  return Number(ns / 1_000_000n);
}

function lstat(full: string): fs.BigIntStats | undefined {
  return fs.lstatSync(full, { bigint: true, throwIfNoEntry: false });
}

function hashOf(bytes: Uint8Array): string {
  return sha256(bytes);
}

/** When this machine last started, in milliseconds since 1970. */
function bootedAt(): number {
  return Date.now() - os.uptime() * 1000;
}

function readText(full: string): string | undefined {
  try {
    return fs.readFileSync(full, 'utf8');
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * The text of a lock another process may be removing. On Windows, reading a file in the
 * moment it is removed fails with a permission error; that lock is as good as gone.
 */
function readLock(full: string): string | undefined {
  try {
    return readText(full);
  } catch (error) {
    if (isBusy(error)) return undefined;
    throw error;
  }
}

/** True when the file exists and was last written more than `ms` ago. */
function olderThan(full: string, ms: number): boolean {
  let stat: fs.Stats | undefined;
  try {
    stat = fs.lstatSync(full, { throwIfNoEntry: false });
  } catch (error) {
    // Being removed on Windows, so not old: whoever removes it is alive.
    if (isBusy(error)) return false;
    throw error;
  }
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

/**
 * The owner written in a lock file, or nothing while the file is empty or half written, or
 * when it does not say which process on which machine holds it.
 */
function ownerOf(text: string): LockOwner | undefined {
  try {
    const value = JSON.parse(text) as Partial<LockOwner> | null;
    const { pid, host, at } = value ?? {};
    if (typeof pid === 'number' && typeof host === 'string' && typeof at === 'number') {
      return { pid, host, at };
    }
  } catch {
    // Not JSON: the owner has not finished writing it, or never will.
  }
  return undefined;
}

/** True when `change` has the shape of a change this adapter journals, with a safe path. */
function isJournalChange(change: JournalChange): boolean {
  if (!isSafePath(change.path)) return false;
  const isTag = (value: unknown): boolean => value === null || typeof value === 'string';
  switch (change.type) {
    case 'write':
      return (
        typeof change.content === 'string' &&
        (change.encoding === 'utf8' || change.encoding === 'base64') &&
        isTag(change.before)
      );
    case 'delete':
      return isTag(change.before);
    case 'append':
      return (
        typeof change.content === 'string' &&
        Number.isSafeInteger(change.size) &&
        change.size >= 0 &&
        typeof change.hash === 'string'
      );
    default:
      return false;
  }
}

/**
 * The journal in `text`, or nothing when it is not one this adapter could have written. The
 * file is read back from disk, where anything may have put it, so its paths are checked
 * like any other.
 */
function journalOf(text: string): Journal | undefined {
  try {
    const value = JSON.parse(text) as Journal;
    if (
      typeof value.version === 'string' &&
      Array.isArray(value.changes) &&
      value.changes.every(isJournalChange)
    ) {
      return value;
    }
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
 * Refuses a board folder that is itself a symbolic link, or a Windows junction, which looks
 * the same here: a cloned repo could point its `.clara` anywhere. Links above the folder are
 * fine (on macOS `/tmp` is one), and so is a folder that does not exist yet.
 */
export function assertRealFolder(root: string): void {
  if (!lstat(root)?.isSymbolicLink()) return;
  throw fail(
    'INVALID_PATH',
    `The board folder ${root} is a symbolic link. Clara only works in a real .clara folder, so it does not follow the link.`,
    'Replace the link with a real .clara folder, or run Clara in the project that holds the folder it points to.',
  );
}

/**
 * Folders that reads found to be real, not links, in the current turn of the event loop.
 * Loading a board reads every file in one turn, and each read would otherwise look at the
 * same folders again: two thousand system calls on a board of a thousand tickets
 * (docs/BENCHMARKS.md). The set is emptied when the turn ends, so a folder swapped for a
 * link later is refused as before. Within the turn, Clara itself makes no links, and
 * another process could as well swap a folder between any look and the open after it.
 * Writes always look again.
 */
const realFolders = new Set<string>();

function rememberFolder(full: string): void {
  if (realFolders.size === 0) setImmediate(() => realFolders.clear());
  realFolders.add(full);
}

/**
 * Looks at every part of `path` below `root` without following links. Returns what is at
 * the end, or nothing when it or a folder above it is missing. A symbolic link anywhere,
 * `root` itself included, is refused, so no path can lead out of the board. With
 * `creating`, a file standing where a folder is needed is an error instead of "missing".
 */
function find(root: string, path: string, creating: boolean): fs.BigIntStats | undefined {
  const reading = !creating;
  if (!reading || !realFolders.has(root)) {
    assertRealFolder(root);
    if (reading) rememberFolder(root);
  }
  const names = path.split('/');
  let full = root;
  let stat: fs.BigIntStats | undefined;
  for (const [index, name] of names.entries()) {
    if (stat !== undefined && !stat.isDirectory()) {
      if (reading) return undefined;
      throw fail(
        'STORAGE_ERROR',
        `"${path}" cannot be stored: ${full} is a file, not a folder.`,
        'Remove or rename that file, or use a different path.',
      );
    }
    // The path is checked safe, so it has no empty, `.` or `..` parts for `join` to fold.
    full = `${full}${sep}${name}`;
    const folder = index < names.length - 1;
    if (reading && folder && realFolders.has(full)) {
      stat = undefined;
      continue;
    }
    stat = lstat(full);
    if (stat === undefined) return undefined;
    if (stat.isSymbolicLink()) {
      throw fail(
        'INVALID_PATH',
        `"${path}" passes through a symbolic link at ${full}.`,
        'Clara does not follow links inside the .clara folder. Replace the link with a real file or folder.',
      );
    }
    if (reading && folder && stat.isDirectory()) rememberFolder(full);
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
      const before = fs.fstatSync(fd, { bigint: true });
      const tag = tagOf(before);
      const bytes = readOpen(fd, Number(before.size));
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

/**
 * Reads `size` bytes from the start of an open file. A file that shrank comes back short and
 * one that grew is cut at `size`; either way its tag changed, and the caller reads it again.
 * Reading to a size already known saves the `fstat` that `readFileSync` makes of its own,
 * which counts on a board of thousands of files (docs/BENCHMARKS.md).
 */
function readOpen(fd: number, size: number): Buffer {
  const bytes = Buffer.allocUnsafe(size);
  let done = 0;
  while (done < size) {
    const read = fs.readSync(fd, bytes, done, size - done, done);
    if (read === 0) break;
    done += read;
  }
  return done === size ? bytes : bytes.subarray(0, done);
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
    const full = join(root, next);
    for (const child of entriesOf(full)) {
      const path = next === '' ? child.name : `${next}/${child.name}`;
      if (!keep(path)) continue;
      if (child.isDirectory()) {
        pending.push(path);
      } else if (child.isFile()) {
        // One name the folder listed, so it is joined by hand: a thousand calls to `join`
        // cost a command a few milliseconds.
        const stat = lstat(`${full}${sep}${child.name}`);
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
  const host = os.hostname();
  /** What this handle wrote to the lock file, while it holds the lock. */
  let held: string | undefined;

  /** True while the lock file is still the one this handle wrote. */
  const holdsLock = (): boolean => held !== undefined && readText(lockPath) === held;

  /**
   * Stops a commit whose lock was taken over by a process that judged it abandoned. Going
   * on would write over that process's work. The journal stays behind, and the new holder
   * finishes the commit from it as long as no file changed in between.
   */
  const keepLock = (): void => {
    if (holdsLock()) return;
    throw fail(
      'LOCKED',
      `Another Clara process took over the lock at ${lockPath} while this commit was running, so the commit stopped part way.`,
      'The process that holds the lock now finishes the commit. Read the board again to see whether your change is there before you try again.',
    );
  };

  /** Replaces a file in one step: readers see the old bytes or the new ones, never a mix. */
  const put = (full: string, bytes: Uint8Array): void => {
    const temp = join(tmpDir, randomHex(8));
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

  /**
   * Everything after the journal is written. Running it again gives the same board. Each
   * write waits until this handle has checked that it still holds the lock.
   */
  const finish = (journal: Journal, step: (name: Step) => void): void => {
    journal.changes.forEach((change, index) => {
      keepLock();
      apply(change);
      if (index === 0) step('applied-one');
    });
    step('applied-all');
    keepLock();
    put(versionPath, encoder.encode(journal.version));
    step('versioned');
    // The commit is complete. If the lock changed hands just now, the journal at this path
    // may be the new holder's: it is left for that holder, who finds nothing left to do.
    if (holdsLock()) fs.rmSync(journalPath, { force: true });
  };

  /**
   * True when the file of `change` is as it was before the commit, or as the commit leaves
   * it: then finishing the commit undoes nothing that happened since.
   */
  const isUntouched = (change: JournalChange): boolean => {
    try {
      fileAt(dir, change.path, change.type !== 'delete');
      const now = readFile(dir, change.path);
      if (change.type === 'append') {
        const bytes = now?.bytes ?? Buffer.alloc(0);
        if (bytes.length < change.size) return false;
        if (hashOf(bytes.subarray(0, change.size)) !== change.hash) return false;
        // After the old end there can only be the start of this commit's own text.
        const own = encoder.encode(change.content);
        const tail = bytes.subarray(change.size);
        return tail.length <= own.length && tail.equals(own.subarray(0, tail.length));
      }
      if (now === undefined) return change.type === 'delete' || change.before === null;
      if (now.tag === change.before) return true;
      return (
        change.type === 'write' && now.bytes.equals(Buffer.from(change.content, change.encoding))
      );
    } catch (error) {
      // A link, a folder or a file now stands where the commit needs its file.
      if (error instanceof ClaraError) return false;
      throw error;
    }
  };

  /**
   * Finishes the commit of a process that died after writing its journal, or that stopped
   * because its lock was taken over. Every file is checked before anything is written.
   */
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
    const changed = journal.changes.filter((change) => !isUntouched(change));
    if (changed.length > 0) {
      const named = changed.slice(0, NAMED_FILES).map((change) => `"${change.path}"`);
      if (changed.length > NAMED_FILES) named.push(`${changed.length - NAMED_FILES} more`);
      throw fail(
        'STORAGE_ERROR',
        `A commit that stopped part way left its record at ${journalPath}, but these files changed since it began: ${named.join(', ')}. Clara did not finish the commit, because that would undo those changes.`,
        `Look at those files and keep the changes you want. Then delete ${journalPath} and run \`clara doctor\`.`,
      );
    }
    finish(journal, quiet);
  };

  const isStale = (text: string): boolean => {
    const owner = ownerOf(text);
    if (owner === undefined) return olderThan(lockPath, UNREADABLE_LOCK_MS);
    // This machine cannot ask another one whether that process still runs.
    if (owner.host !== host) return Date.now() - owner.at > staleLockMs;
    // A living process may hold the lock as long as its commit takes. Its id is given out
    // again after a restart, so a lock from before the last start is abandoned in any case.
    return isGone(owner.pid) || owner.at < bootedAt() - BOOT_SLACK_MS;
  };

  /**
   * Removes the lock when its owner is gone. Two processes may both decide that, and the
   * second must not remove the lock the first one takes right after. So only the holder of
   * `lock.steal` may remove it, and only if it is still the lock that was judged.
   */
  const stealIfStale = (): void => {
    const seen = readLock(lockPath);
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
      if (readLock(lockPath) === seen) insist(() => fs.rmSync(lockPath, { force: true }));
    } finally {
      fs.rmSync(stealPath, { force: true });
    }
  };

  /** Returns the text written to the lock file, or nothing when someone else holds it. */
  const takeLock = (): string | undefined => {
    const mine = JSON.stringify({
      pid: process.pid,
      host,
      nonce: randomHex(8),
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
    held = mine;
    try {
      // Temporary files only exist while the lock is held, so any found now are leftovers.
      for (const name of fs.readdirSync(tmpDir)) {
        fs.rmSync(join(tmpDir, name), { recursive: true, force: true });
      }
      recover();
      return run();
    } finally {
      held = undefined;
      // A lock that was taken over in the meantime belongs to someone else now.
      insist(() => {
        if (readText(lockPath) === mine) fs.rmSync(lockPath, { force: true });
      });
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

  /**
   * Checks one change against the board and turns it into its journal form, together with
   * how the file looks now. Runs under the lock, so the board cannot change in between.
   */
  const record = (change: Change): JournalChange => {
    const { path } = change;
    const stat = fileAt(disk.dir, path, change.type !== 'delete');
    if (change.type === 'append') {
      const bytes = readFile(disk.dir, path)?.bytes ?? Buffer.alloc(0);
      // Decided here and kept in the journal, so finishing the commit later writes the
      // same bytes, whatever the file ends in by then.
      const newline = bytes.length > 0 && bytes[bytes.length - 1] !== NEWLINE;
      return {
        type: 'append',
        path,
        content: newline ? `\n${change.content}` : change.content,
        size: bytes.length,
        hash: hashOf(bytes),
      };
    }
    const before = stat ? tagOf(stat) : null;
    if (change.ifTag !== undefined && change.ifTag !== before) {
      conflict(`"${path}" changed since it was read.`);
    }
    if (change.type === 'delete') return { type: 'delete', path, before };
    return typeof change.content === 'string'
      ? { type: 'write', path, encoding: 'utf8', content: change.content, before }
      : {
          type: 'write',
          path,
          encoding: 'base64',
          content: Buffer.from(change.content).toString('base64'),
          before,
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
        // `find` checks the board folder itself for every other folder.
        if (folder === '') assertRealFolder(disk.dir);
        else if (!find(disk.dir, folder, false)?.isDirectory()) return [];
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
            version: `${(Number.parseInt(current, 10) || 0) + 1}-${randomHex(4)}`,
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

    append(key, text) {
      return guard(`add to the local key "${key}" in ${disk.dir}`, () => {
        const path = inLocal(key);
        // Under the lock, like `set`: the folder it needs could otherwise be pruned between
        // making it and opening the file. A log needs no flush to disk; a crash loses the
        // last lines, which is all a log written up to the crash can say anyway.
        return disk.locked(() => {
          fileAt(disk.dir, path, true);
          const full = join(disk.dir, path);
          fs.mkdirSync(dirname(full), { recursive: true });
          fs.appendFileSync(full, text, 'utf8');
        });
      });
    },

    swap(key, expected, value) {
      return guard(`swap the local key "${key}" in ${disk.dir}`, () => {
        const path = inLocal(key);
        // Under the lock, which every process writing this board takes: nothing can change
        // the value between reading it and writing the new one.
        return disk.locked(() => {
          const file = readFile(disk.dir, path);
          const current = file ? decoder.decode(file.bytes) : null;
          if (current !== expected) return false;
          if (value === null) disk.remove(path);
          else {
            fileAt(disk.dir, path, true);
            disk.put(join(disk.dir, path), encoder.encode(value));
          }
          return true;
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
