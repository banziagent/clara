/**
 * Upgrading a board written in an older format (C4.8). Each step takes the files of a board
 * from one format version to the next and nothing else. Version 1 is the first format, so
 * the list of steps is empty today; the planner and the runner (`project.migrate`) are in
 * place and tested with synthetic steps, so version 2 only has to add its step here.
 */
import { fail } from '../errors.js';
import { FORMAT_VERSION, PACKAGE_NAME } from '../version.js';

/** The files of a board by path, as text. A step returns the files it changes. */
export type BoardFiles = ReadonlyMap<string, string>;

export interface MigrationStep {
  /** The version this step reads. It writes version `from + 1`. */
  from: number;
  /** One sentence for the `migrated` event and for `clara migrate --dry-run`. */
  description: string;
  /**
   * Returns the files to write (new text) and to remove (`null`). It must not touch
   * `config.json`'s `version`: the runner sets that once all steps have run.
   */
  migrate(files: BoardFiles): ReadonlyMap<string, string | null>;
}

/** Every step there is, oldest first. Empty while the format is at version 1. */
export const MIGRATIONS: readonly MigrationStep[] = [];

/**
 * The steps that take a board from `from` to `to`, in order. Refuses a board that is newer
 * than this Clara, and a gap in the list of steps, which would be a bug in Clara.
 */
export function planMigration(
  from: number,
  to: number = FORMAT_VERSION,
  steps: readonly MigrationStep[] = MIGRATIONS,
): MigrationStep[] {
  if (!Number.isInteger(from) || from < 1) {
    throw fail(
      'PARSE_ERROR',
      `config.json says the format version is ${String(from)}, which is not a version.`,
      'Set "version" in .clara/config.json to the number the board was created with, usually 1.',
    );
  }
  if (from > to) {
    throw fail(
      'UNSUPPORTED_VERSION',
      `The board uses format version ${from}, and this Clara reads up to version ${to}.`,
      `Upgrade Clara: npm install -g ${PACKAGE_NAME}@latest, or run it with npx ${PACKAGE_NAME}@latest.`,
      { board: from, supported: to },
    );
  }
  const plan: MigrationStep[] = [];
  for (let version = from; version < to; version++) {
    const step = steps.find((candidate) => candidate.from === version);
    if (step === undefined) {
      throw fail(
        'INTERNAL',
        `Clara has no migration from format version ${version} to ${version + 1}.`,
        'This is a bug in Clara. Please report it with the output of `clara doctor`.',
        { from: version },
      );
    }
    plan.push(step);
  }
  return plan;
}

/**
 * Runs the steps over the files and returns every file that ends up different, with
 * `null` for a file that was removed. Steps see the output of the steps before them.
 */
export function applyMigration(
  files: BoardFiles,
  steps: readonly MigrationStep[],
): Map<string, string | null> {
  const current = new Map(files);
  const touched = new Set<string>();
  for (const step of steps) {
    for (const [path, content] of step.migrate(current)) {
      touched.add(path);
      if (content === null) current.delete(path);
      else current.set(path, content);
    }
  }
  const changes = new Map<string, string | null>();
  for (const path of [...touched].sort()) {
    const after = current.get(path) ?? null;
    if (after !== (files.get(path) ?? null)) changes.set(path, after);
  }
  return changes;
}
