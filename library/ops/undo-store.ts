/**
 * Undo records (rule 15, D-010). After a person's operation commits, the engine keeps what
 * each file held before and after it in the machine-local store. `undo` puts the old text
 * back when nothing has touched those files since, and appends one `undone` event naming
 * the events it cancels. Agents get no undo: their work is reviewed instead, and a person
 * can always move a ticket back.
 *
 * Records are keyed by the first event id, a ULID, so the keys sort oldest first. The last
 * fifty are kept.
 */
import type { LocalStore } from '../storage/types.js';

export const UNDO_PREFIX = 'undo';
export const UNDO_LIMIT = 50;

export interface UndoFile {
  path: string;
  /** What the file held before the operation, or `null` when it did not exist. */
  before: string | null;
  /** What the operation left in it, or `null` when it removed the file. */
  after: string | null;
}

export interface UndoRecord {
  op: string;
  actor: string;
  ts: string;
  /** The events the operation recorded, which an undo cancels. */
  events: string[];
  files: UndoFile[];
}

function isRecord(value: unknown): value is UndoRecord {
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.op === 'string' &&
    typeof record.actor === 'string' &&
    typeof record.ts === 'string' &&
    Array.isArray(record.events) &&
    record.events.every((id) => typeof id === 'string') &&
    Array.isArray(record.files) &&
    record.files.every((file: unknown) => {
      if (file === null || typeof file !== 'object') return false;
      const entry = file as Record<string, unknown>;
      const text = (v: unknown) => v === null || typeof v === 'string';
      return typeof entry.path === 'string' && text(entry.before) && text(entry.after);
    })
  );
}

/** Saves a record and forgets the oldest beyond the limit. */
export async function recordUndo(local: LocalStore, record: UndoRecord): Promise<void> {
  const first = record.events[0] as string;
  await local.set(`${UNDO_PREFIX}/${first}.json`, `${JSON.stringify(record)}\n`);
  const keys = await local.keys(UNDO_PREFIX);
  for (const key of keys.slice(0, Math.max(0, keys.length - UNDO_LIMIT))) {
    await local.set(key, null);
  }
}

/** The record under `key`, or nothing when it is gone or cannot be read. */
async function readRecord(local: LocalStore, key: string): Promise<UndoRecord | undefined> {
  const text = await local.get(key);
  if (text === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** The record `actor` made for the change whose first event is `first`, with its key. */
export async function undoOf(
  local: LocalStore,
  first: string,
  actor: string,
): Promise<{ key: string; record: UndoRecord } | undefined> {
  const key = `${UNDO_PREFIX}/${first}.json`;
  const record = await readRecord(local, key);
  return record?.actor === actor ? { key, record } : undefined;
}

/** The newest record made by `actor`, with its key. Unreadable records are skipped. */
export async function latestUndo(
  local: LocalStore,
  actor: string,
): Promise<{ key: string; record: UndoRecord } | undefined> {
  const keys = await local.keys(UNDO_PREFIX);
  for (let i = keys.length - 1; i >= 0; i--) {
    const key = keys[i] as string;
    const record = await readRecord(local, key);
    if (record?.actor === actor) return { key, record };
  }
  return undefined;
}
