/**
 * Storage that lives in memory. It is the reference implementation of the contract: tests,
 * the demo, replays and the browser's scratch boards all use it. It runs anywhere.
 */
import { fail } from '../errors.js';
import { assertSafeKey, assertSafePath, assertSafePrefix, isUnder } from './paths.js';
import type {
  Change,
  CommitResult,
  LocalStore,
  Storage,
  StorageChangeEvent,
  StorageEntry,
  StorageFile,
} from './types.js';

interface Stored {
  bytes: Uint8Array;
  tag: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const NEWLINE = 0x0a;

function conflict(message: string): never {
  throw fail(
    'CONFLICT',
    message,
    'The board changed while this was running. Read it again and retry.',
  );
}

export interface MemoryStorage extends Storage {
  /** A deep copy of every file as text, for assertions and snapshots. */
  snapshot(): Record<string, string>;
  /** The commit messages so far, oldest first. */
  readonly messages: readonly string[];
}

/** Builds a memory storage, optionally starting from a set of files. */
export function memoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const files = new Map<string, Stored>();
  const listeners = new Set<(event: StorageChangeEvent) => void>();
  const messages: string[] = [];
  let counter = 0;
  let version = 0;

  const store = (path: string, bytes: Uint8Array) => {
    counter += 1;
    files.set(path, { bytes, tag: `m${counter}` });
  };
  for (const [path, content] of Object.entries(initial)) {
    store(assertSafePath(path), encoder.encode(content));
  }

  return {
    kind: 'memory',
    messages,

    async read(path): Promise<StorageFile | null> {
      const file = files.get(assertSafePath(path));
      return file ? { path, content: decoder.decode(file.bytes), tag: file.tag } : null;
    },

    async readBytes(path) {
      const file = files.get(assertSafePath(path));
      return file ? file.bytes.slice() : null;
    },

    async list(prefix): Promise<StorageEntry[]> {
      const folder = assertSafePrefix(prefix);
      const entries: StorageEntry[] = [];
      for (const [path, file] of files) {
        if (path !== folder && isUnder(path, folder)) entries.push({ path, tag: file.tag });
      }
      return entries.sort((a, b) => (a.path < b.path ? -1 : 1));
    },

    async version() {
      return `v${version}`;
    },

    async commit(changes: Change[], message: string, expectedVersion?: string) {
      // Check everything first, so a refused commit changes nothing.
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
      if (changes.length === 0) return { version: `v${version}` };
      if (expectedVersion !== undefined && expectedVersion !== `v${version}`) {
        conflict(`The board is at ${`v${version}`}, not ${expectedVersion}.`);
      }
      for (const change of changes) {
        if (change.type === 'append' || change.ifTag === undefined) continue;
        const current = files.get(change.path)?.tag ?? null;
        if (current !== change.ifTag) conflict(`"${change.path}" changed since it was read.`);
      }

      for (const change of changes) {
        if (change.type === 'delete') {
          files.delete(change.path);
        } else if (change.type === 'write') {
          const bytes =
            typeof change.content === 'string'
              ? encoder.encode(change.content)
              : change.content.slice();
          store(change.path, bytes);
        } else {
          const before = files.get(change.path)?.bytes ?? new Uint8Array(0);
          // A file saved without its final newline still gets the text on a line of its own.
          const newline = before.length > 0 && before[before.length - 1] !== NEWLINE;
          const extra = encoder.encode(newline ? `\n${change.content}` : change.content);
          const joined = new Uint8Array(before.length + extra.length);
          joined.set(before, 0);
          joined.set(extra, before.length);
          store(change.path, joined);
        }
      }
      version += 1;
      messages.push(message);
      const event = { paths: changes.map((change) => change.path) };
      for (const listener of [...listeners]) listener(event);
      const result: CommitResult = { version: `v${version}` };
      return result;
    },

    watch(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    snapshot() {
      const out: Record<string, string> = {};
      for (const path of [...files.keys()].sort()) {
        out[path] = decoder.decode((files.get(path) as Stored).bytes);
      }
      return out;
    },
  };
}

/** A local store that lives in memory. */
export function memoryLocalStore(): LocalStore {
  const values = new Map<string, string>();
  return {
    async get(key) {
      return values.get(assertSafeKey(key)) ?? null;
    },
    async set(key, value) {
      assertSafeKey(key);
      if (value === null) values.delete(key);
      else values.set(key, value);
    },
    async append(key, text) {
      assertSafeKey(key);
      values.set(key, (values.get(key) ?? '') + text);
    },
    async swap(key, expected, value) {
      assertSafeKey(key);
      if ((values.get(key) ?? null) !== expected) return false;
      if (value === null) values.delete(key);
      else values.set(key, value);
      return true;
    },
    async keys(prefix) {
      const folder = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
      return [...values.keys()].filter((key) => key !== folder && isUnder(key, folder)).sort();
    },
  };
}
