/**
 * The one storage contract (C4.2). A board is a set of text files addressed by a relative
 * path with forward slashes, such as `tickets/GEN-12.md`. Every adapter (memory, disk,
 * GitHub) implements this interface and passes the same conformance suite.
 *
 * The folders `.local/` and `.cache/` are private to a machine. They are never visible
 * through this interface; machine-local state goes through `LocalStore` instead.
 */

export interface StorageFile {
  path: string;
  content: string;
  /**
   * An opaque marker for this exact content. Two reads of the same path that return the
   * same tag returned the same content. Tags from different adapters are not comparable.
   */
  tag: string;
}

export interface StorageEntry {
  path: string;
  tag: string;
}

export type Change =
  | {
      type: 'write';
      path: string;
      content: string | Uint8Array;
      /**
       * Make the write conditional: a tag means "only if the file still has this tag",
       * `null` means "only if the file does not exist". Left out, the write is unconditional.
       */
      ifTag?: string | null;
    }
  | {
      type: 'delete';
      path: string;
      /** Only delete if the file still has this tag. Deleting a missing file is a no-op. */
      ifTag?: string;
    }
  | {
      /**
       * Adds text to the end of a file on a line of its own, creating the file when missing.
       * Used for the activity log. When the file exists, is not empty and does not end in
       * `\n` (an editor saved it without its final newline), the adapter writes `\n` before
       * the text, so the text never runs on from the last line of the file.
       */
      type: 'append';
      path: string;
      content: string;
    };

export interface CommitResult {
  /** The version of the board after the commit. */
  version: string;
}

export interface StorageChangeEvent {
  /** Paths that may have changed, when the adapter knows them. */
  paths: string[];
}

export interface Storage {
  /** `memory`, `disk` or `github`. Used in messages, never in logic. */
  readonly kind: string;

  /** The file's text and tag, or `null` when it does not exist. */
  read(path: string): Promise<StorageFile | null>;

  /** The file's raw bytes (attachments), or `null` when it does not exist. */
  readBytes(path: string): Promise<Uint8Array | null>;

  /**
   * Every file under a folder, at any depth, sorted by path. `list('tickets')` returns
   * `tickets/GEN-1.md` and so on; `list('')` returns the whole board.
   */
  list(prefix: string): Promise<StorageEntry[]>;

  /** An opaque marker that changes with every commit. */
  version(): Promise<string>;

  /**
   * Applies every change, or none of them. With `expectedVersion`, the commit is refused
   * with `CONFLICT` when the board has moved on since that version was read; a conditional
   * change whose tag no longer matches is refused the same way. Two commits racing from the
   * same version never both succeed. An empty list of changes commits nothing and returns
   * the current version.
   */
  commit(changes: Change[], message: string, expectedVersion?: string): Promise<CommitResult>;

  /** Calls the listener after the board changes, from this process or another. Returns "stop". */
  watch?(listener: (event: StorageChangeEvent) => void): () => void;
}

/**
 * Small machine-local state: undo records, saved plan proposals, run records and their logs.
 * On disk it is `.clara/.local/`. It is never committed and never shared, and a host may leave it out
 * (the hosted board has none), in which case the features that need it say so.
 */
export interface LocalStore {
  get(key: string): Promise<string | null>;
  /** `null` removes the key. */
  set(key: string, value: string | null): Promise<void>;
  /** Keys under a folder, sorted. */
  keys(prefix: string): Promise<string[]>;
  /**
   * Adds text to the end of a value, which is created when there is none: for logs that
   * grow while a run goes. Two appends never interleave their text.
   */
  append(key: string, text: string): Promise<void>;
  /**
   * Sets the value only when it is still `expected`, in one step that no other process can
   * come between: `null` as `expected` means the key has no value, and as `value` removes it.
   * True when it was set. For a claim several processes may race for, such as a ticket's run.
   */
  swap(key: string, expected: string | null, value: string | null): Promise<boolean>;
}
