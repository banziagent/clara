/**
 * The board, remembered between commands (D-042). Every command reads the whole board, and
 * reading and parsing a thousand ticket files takes longer than starting Node. So the parsed
 * files are kept, one cache file per board under `CLARA_HOME/cache/`, and a file is reused
 * only while its disk tag (size, change time to the nanosecond, inode) is the one it was
 * parsed at. That is what Git's index trusts to skip unchanged files.
 *
 * The cache lives under CLARA_HOME and never in the repository, so nothing a clone or a pull
 * brings can stand in for what the board's files say. A file changed in the few seconds
 * before a command started is not kept: a file system's clock ticks coarsely, and a second
 * change of the same size in the same tick would keep the tag (Git calls such a file
 * "racily clean"). A cache that cannot be read is treated as empty, and one that cannot be
 * written is left alone: it is only ever a shortcut, and deleting it is always safe.
 */
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { randomHex } from '../library/node/crypto.js';
import { claraHome } from '../library/node/home.js';
import {
  type BoardCache,
  cachedFiles,
  createBoardCache,
  restoreBoardCache,
} from '../library/ops/load.js';
import { diskTagTime } from '../library/storage/fs.js';
import { BUILD } from '../library/version.js';

/** A file changed less than this long before the command started is read again next time. */
export const SETTLE_MS = 5000;

/** The layout of the cache file. */
const LAYOUT = 1;

/**
 * Run from the sources, there is no build digest, and each process counts as its own build:
 * a parser being edited is never answered from a cache it wrote before the edit.
 */
const THIS_BUILD = BUILD ?? `unbundled-${process.pid}-${Date.now().toString(36)}`;

/** A board's cache, open for one command. */
export interface KeptCache {
  readonly cache: BoardCache;
  /** The `.clara` folder the cache is for. */
  readonly board: string;
  /** When the command started, by this machine's clock, in milliseconds since 1970. */
  readonly startedAt: number;
  /** What the cache file held, path to tag, so an unchanged cache is not written again. */
  readonly held: ReadonlyMap<string, string>;
}

/** The board's real path and the cache file for it, or nothing while the board does not exist. */
function locate(
  env: Record<string, string | undefined>,
  board: string,
): { real: string; file: string } | undefined {
  let real: string;
  try {
    // The system's own answer, so a board reached through a Windows short name is one board.
    real = fs.realpathSync.native(board);
  } catch {
    return undefined;
  }
  return { real, file: join(claraHome(env), 'cache', `${fnv128(real)}.json`) };
}

const FNV_OFFSET = 0x6c62272e07bb014262b821756295c58dn;
const FNV_PRIME = 0x0000000001000000000000000000013bn;
const BITS_128 = (1n << 128n) - 1n;

/**
 * The 128-bit FNV-1a hash of a path's UTF-8 bytes, as 32 hex digits. It only names the
 * cache file, and the file says which board it holds, so two paths with one name would cost
 * each other their cache and nothing more; a cryptographic hash would load Node's crypto
 * module, about 3 ms, on every command (D-123).
 */
function fnv128(text: string): string {
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(text)) {
    hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & BITS_128;
  }
  return hash.toString(16).padStart(32, '0');
}

/** Whether an error is the file system refusing, which carries a code such as `ENOSPC`. */
const saysNo = (error: unknown): boolean =>
  typeof (error as { code?: unknown } | null)?.code === 'string';

/** Reads the cache of the board in `board`, empty when there is none or it is not usable. */
export function openCache(
  env: Record<string, string | undefined>,
  board: string,
  startedAt: number = Date.now(),
): KeptCache {
  const empty: KeptCache = { cache: createBoardCache(), board, startedAt, held: new Map() };
  const place = locate(env, board);
  if (place === undefined) return empty;
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(place.file, 'utf8'));
  } catch {
    // Missing, unreadable, or cut short by a full disk: the board is read in full instead.
    return empty;
  }
  if (typeof data !== 'object' || data === null) return empty;
  const kept = data as Record<string, unknown>;
  if (kept.layout !== LAYOUT || kept.build !== THIS_BUILD || kept.board !== place.real) {
    return empty;
  }
  const cache = restoreBoardCache(kept.files);
  if (cache === undefined) return empty;
  const held = new Map([...cache.files].map(([path, { tag }]) => [path, tag]));
  return { cache, board, startedAt, held };
}

/**
 * Writes the cache back when it would spare the next command some reading: when a file that
 * had settled before this command started is not in it yet. Files that changed since stay out
 * until a later command finds them settled. An entry for a file that has changed or gone can
 * never be used again, since its tag is not the file's, so it is no reason to write; the next
 * write leaves it out.
 */
export function saveCache(env: Record<string, string | undefined>, kept: KeptCache): void {
  const settled = kept.startedAt - SETTLE_MS;
  // A file the cache already holds at this tag had settled when it was kept, so only the
  // others need their change time read, which is most of what this costs when nothing changed.
  const files = cachedFiles(kept.cache).filter(([path, tag]) => {
    if (kept.held.get(path) === tag) return true;
    const changed = diskTagTime(tag);
    return changed !== undefined && changed <= settled;
  });
  if (files.every(([path, tag]) => kept.held.get(path) === tag)) return;
  const place = locate(env, kept.board);
  if (place === undefined) return;
  const text = JSON.stringify({ layout: LAYOUT, build: THIS_BUILD, board: place.real, files });
  // Written aside and renamed into place, so another command never reads half of it.
  const temp = `${place.file}.${process.pid}-${randomHex(4)}.tmp`;
  try {
    fs.mkdirSync(dirname(place.file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(temp, text, { mode: 0o600 });
    fs.renameSync(temp, place.file);
  } catch (error) {
    // A full disk or a read-only home: the next command reads the board in full. Anything
    // that is not the file system saying no is a bug, and is not hidden.
    if (!saysNo(error)) throw error;
    try {
      fs.rmSync(temp, { force: true });
    } catch (cleanup) {
      // Where the folder could not be made, there is no file to remove either.
      if (!saysNo(cleanup)) throw cleanup;
    }
  }
}

/** How often a project's mark is renewed: often enough to sort projects by when they were used. */
export const MARK_EVERY_MS = 60 * 60 * 1000;

/**
 * Marks the board in `board` as one this machine uses, for `clara projects` (D-166): a file
 * under `CLARA_HOME/projects/` naming the board, written when missing and renewed at most once
 * an hour, so most commands only look at it. Like the cache, it is only a shortcut: a mark that
 * cannot be written is left alone, and deleting them all only empties the list until each
 * project's next command.
 */
export function markProject(
  env: Record<string, string | undefined>,
  board: string,
  now: number = Date.now(),
): void {
  const place = locate(env, board);
  if (place === undefined) return;
  const file = join(claraHome(env), 'projects', `${fnv128(place.real)}.json`);
  try {
    if (now - fs.statSync(file).mtimeMs < MARK_EVERY_MS) return;
  } catch (error) {
    if (!saysNo(error)) throw error;
  }
  const temp = `${file}.${process.pid}-${randomHex(4)}.tmp`;
  try {
    fs.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(temp, `${JSON.stringify({ board: place.real })}\n`, { mode: 0o600 });
    fs.renameSync(temp, file);
  } catch (error) {
    if (!saysNo(error)) throw error;
    try {
      fs.rmSync(temp, { force: true });
    } catch (cleanup) {
      if (!saysNo(cleanup)) throw cleanup;
    }
  }
}
