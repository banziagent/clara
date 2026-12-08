/**
 * What a ticket's branch changes, as the review room shows it (D9, D-115): the files with the
 * lines each adds and removes, and the diff itself, cut at a size a page can hold. Reading it
 * takes git and a checkout, so a session has it only where both are (`Session.repo`); the
 * hosted app has neither, and says so.
 */
import { z } from 'zod';
import type { GitHistory } from './history.js';
import { branchSchema } from './schemas.js';

/** Characters of diff a review shows before it is cut, at a line's end. */
export const DIFF_CHARS = 400_000;

export const changedFileSchema = z.strictObject({
  path: z.string(),
  /** Lines added; 0 for a binary file, whose lines git does not count. */
  added: z.number().int().min(0),
  removed: z.number().int().min(0),
});

export const branchChangesSchema = z.strictObject({
  /** The branch the work goes into: `conductor.base_branch`, or its epic's branch (D-179). */
  base: branchSchema,
  /** The ticket's branch. */
  branch: branchSchema,
  files: z.array(changedFileSchema),
  diff: z.strictObject({
    /** A unified diff, as `git diff base...branch` writes it. */
    text: z.string(),
    /** True when the diff was longer than `DIFF_CHARS` and ends early. */
    cut: z.boolean(),
  }),
});

export type ChangedFile = z.infer<typeof changedFileSchema>;
export type BranchChanges = z.infer<typeof branchChangesSchema>;

/** What review reads of the repository a board lives in. */
export interface RepoReader {
  /**
   * What `branch` changes since it left `base`, or undefined when this checkout cannot tell:
   * the branch is not here, the base is not, or git is missing. With a `limit` of 0 only the
   * files are read, and the diff is left empty.
   */
  changes(base: string, branch: string, limit: number): Promise<BranchChanges | undefined>;
  /** What sync reads (D-129). Absent where there is no checkout to read. */
  history?: GitHistory;
  /** What the brain reads of the repository (D-170). Absent where there is no checkout. */
  sources?: RepoSources;
}

/** A document of the repository, from its top. */
export interface SourceFile {
  path: string;
  content: string;
}

/** The repository's own documents and files, read only (D-170, D15). */
export interface RepoSources {
  /**
   * Where the board sits, from the top of the repository, such as `.clara`; absent when it is
   * kept outside the repository.
   */
  board?: string;
  /**
   * The Markdown documents the patterns match, sorted by path, with how many matched but were
   * not read: too big, a link, or outside the repository.
   */
  documents(globs: readonly string[]): Promise<{ files: SourceFile[]; skipped: number }>;
  /** Which of these paths are plain files of the repository. */
  existing(paths: readonly string[]): Promise<Set<string>>;
}
