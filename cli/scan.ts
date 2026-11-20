/**
 * `clara scan` (D4): the TODO and FIXME comments in the files git tracks, proposed as tickets,
 * and made with --apply. This file reads the files; `library/scan/todos.ts` finds the comments
 * in each, and `board.scan` makes the tickets, leaving out comments that have one already.
 *
 * Only what git tracks is read, so build output, dependencies and anything ignored or not yet
 * added stay out. A link is never followed, as it could lead out of the repository, and the
 * board's own folder, a binary file and a file over a megabyte are skipped.
 */
import { lstat, readFile, realpath } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fail } from '../library/errors.js';
import { trackedFiles } from '../library/git/repo.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { SCAN_MAX } from '../library/ops/scan.js';
import { findComments, type ScanComment } from '../library/scan/todos.js';
import { slashed, within } from './inside.js';
import { plural } from './print.js';
import type { Context } from './run.js';

type Custom = (context: Context, input: Record<string, unknown>) => Promise<number>;

/** The largest file read, in bytes: past this a file is data or generated, not code. */
export const SCAN_FILE_MAX = 1_000_000;
/** How far into a file a zero byte is looked for, as git does to call a file binary. */
const BINARY_PROBE = 8000;

interface Proposed {
  path: string;
  line: number;
  marker: string;
  title: string;
  type: string;
  ticket: string | null;
}

interface Scanned {
  created: Proposed[];
  existing: Proposed[];
  apply: boolean;
}

/** What the files held, and what was left unread. */
export interface FoundInFiles {
  comments: ScanComment[];
  files: number;
  skipped: { binary: number; large: number };
}

/** The paths given, as git should read them from `root`: each inside it. */
function pathspecs(context: Context, root: string, given: string): string[] {
  const words = given.split(/\s+/).filter((word) => word !== '');
  return words.map((word) => {
    const path = resolve(context.io.cwd, word);
    if (!within(path, root)) {
      throw fail(
        'INVALID_PATH',
        `${word} is outside the repository at ${root}.`,
        'Name files or folders inside it, such as src, or leave them out to scan it all.',
      );
    }
    return slashed(relative(root, path)) || '.';
  });
}

/** Reads every file git tracks under `root`, or under `paths`, for its comments. */
export async function scanFiles(
  root: string,
  board: string,
  paths: readonly string[] = [],
): Promise<FoundInFiles> {
  const files = trackedFiles(root, paths);
  if (files === undefined) {
    throw fail(
      'GIT_ERROR',
      paths.length === 0
        ? `clara scan reads the files git tracks, and ${root} is not in a git repository.`
        : `git could not list the files in ${paths.join(', ')}.`,
      paths.length === 0
        ? 'Run it in a git repository, after committing or adding the files to scan.'
        : 'Name files or folders inside the repository, such as src.',
    );
  }
  const found: FoundInFiles = { comments: [], files: 0, skipped: { binary: 0, large: 0 } };
  const realRoot = await realpath(root);
  for (const path of files) {
    if (path === board || path.startsWith(`${board}/`) || path.startsWith('.clara/')) continue;
    const full = join(root, ...path.split('/'));
    let size: number;
    try {
      const stat = await lstat(full);
      // A link could lead anywhere, and a submodule is a folder: neither is read.
      if (!stat.isFile()) continue;
      // Nor is a file reached through a folder that became a link after it was committed.
      if (!within(await realpath(full), realRoot)) continue;
      size = stat.size;
    } catch {
      // Deleted since it was committed: there is nothing to read.
      continue;
    }
    if (size > SCAN_FILE_MAX) {
      found.skipped.large += 1;
      continue;
    }
    const bytes = await readFile(full);
    if (bytes.subarray(0, BINARY_PROBE).includes(0)) {
      found.skipped.binary += 1;
      continue;
    }
    found.files += 1;
    for (const comment of findComments(path, bytes.toString('utf8'))) {
      found.comments.push({ path, ...comment });
    }
  }
  return found;
}

function rows(items: readonly Proposed[], withTicket: boolean): string[] {
  const where = items.map((item) => `${item.path}:${item.line}`);
  const width = Math.min(40, Math.max(0, ...where.map((text) => text.length)));
  const idWidth = Math.max(0, ...items.map((item) => (item.ticket ?? '').length));
  return items.map((item, index) => {
    const id = withTicket ? `${(item.ticket ?? '').padEnd(idWidth)}  ` : '';
    return `  ${id}${item.type.padEnd(4)}  ${(where[index] as string).padEnd(width)}  ${item.title}`;
  });
}

export const scan: Custom = async (context, input) => {
  const p = context.printer.paint;
  // Without a board there is nowhere to put the tickets, so no file is read.
  context.session();
  const root = context.place.worktree ?? context.place.root;
  const given = typeof input.paths === 'string' ? pathspecs(context, root, input.paths) : [];
  const board = slashed(relative(root, context.place.dir));
  const found = await scanFiles(root, board, given);
  if (found.comments.length > SCAN_MAX) {
    throw fail(
      'INVALID_INPUT',
      `Found ${found.comments.length} TODO and FIXME comments, more than the ${SCAN_MAX} one scan takes.`,
      'Scan a part of the repository at a time, as in `clara scan src`.',
    );
  }
  const apply = input.apply === true;
  const op = findOperation('board.scan') as AnyOperation;
  const result = (await context.call<Scanned>(op, { comments: found.comments, apply })).value;
  if (context.globals.json) {
    context.json({ ...result, files: found.files, skipped: found.skipped });
    return 0;
  }
  if (context.globals.quiet) return 0;
  const lines: string[] = [];
  const { created, existing } = result;
  const already =
    existing.length === 0
      ? ''
      : ` ${plural(existing.length, 'comment has', 'comments have')} a ticket already.`;
  if (created.length === 0) {
    lines.push(
      found.comments.length === 0
        ? `No TODO or FIXME comments in the ${plural(found.files, 'file')} git tracks here.`
        : `Every TODO and FIXME comment has a ticket already: ${plural(existing.length, 'comment')}.`,
    );
  } else if (apply) {
    lines.push(
      `Made ${plural(created.length, 'ticket')} in the backlog from TODO and FIXME comments:`,
      ...rows(created, true),
    );
    if (already !== '') lines.push(p.dim(already.trim()));
  } else {
    lines.push(
      `${plural(created.length, 'comment')} would become ${created.length === 1 ? 'a ticket' : 'tickets'} in the backlog:`,
      ...rows(created, false),
    );
    if (already !== '') lines.push(p.dim(already.trim()));
    lines.push(p.dim('Nothing is on the board yet. Run `clara scan --apply` to make them.'));
  }
  const { binary, large } = found.skipped;
  if (binary + large > 0) {
    const parts = [
      ...(binary > 0 ? [`${plural(binary, 'binary file')}`] : []),
      ...(large > 0 ? [`${plural(large, 'file')} over 1 MB`] : []),
    ];
    lines.push(p.dim(`Skipped ${parts.join(' and ')}.`));
  }
  context.out(lines);
  return 0;
};
