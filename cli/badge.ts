/**
 * `clara badge` (D12, D-131): the board as an SVG badge, written to standard output or to a
 * file in the repository. The active sprint's progress, a named sprint's, or, with no sprint
 * running, how many tickets are open.
 */
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fail, isClaraError } from '../library/errors.js';
import { type Badge, badgeSvg, openBadge, sprintBadge } from '../library/export/badge.js';
import type { Sprint, Ticket } from '../library/model/types.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { insideRoot, slashed, writePlain } from './inside.js';
import type { Context } from './run.js';

type Custom = (context: Context, input: Record<string, unknown>) => Promise<number>;

interface Shown {
  sprint: Sprint;
  tickets: Ticket[];
  done: number;
  points: number;
  points_done: number;
}

export async function makeBadge(context: Context, id: string | undefined): Promise<Badge> {
  try {
    const op = findOperation('sprint.show') as AnyOperation;
    const shown = (await context.call<Shown>(op, id === undefined ? {} : { id })).value;
    return sprintBadge(shown.sprint, { ...shown, tickets: shown.tickets.length });
  } catch (error) {
    // No sprint running: the badge counts what is open instead.
    if (id !== undefined || !isClaraError(error) || error.code !== 'NOT_FOUND') throw error;
    const op = findOperation('ticket.list') as AnyOperation;
    const open = await context.call<{ count: number }>(op, { query: 'is:open -is:epic' });
    return openBadge(open.value.count);
  }
}

/**
 * Where `--out` points, which must be inside the repository, links followed: Clara writes
 * nowhere else.
 */
async function outPath(context: Context, out: string): Promise<string> {
  const path = resolve(context.io.cwd, out);
  const inside = relative(context.place.root, path);
  if (inside === '') {
    throw fail(
      'INVALID_PATH',
      `${out} is the repository itself.`,
      'Name a file, such as docs/badge.svg.',
    );
  }
  if (
    inside.startsWith('..') ||
    isAbsolute(inside) ||
    !(await insideRoot(path, context.place.root))
  ) {
    throw fail(
      'INVALID_PATH',
      `${out} is outside the repository at ${context.place.root}.`,
      'Write the badge to a file inside the repository, such as docs/badge.svg, or leave out --out to print it.',
    );
  }
  if (inside.split(/[\\/]/)[0] === '.git') {
    throw fail('INVALID_PATH', `${out} is inside git's own folder.`, 'Choose a file outside .git.');
  }
  return path;
}

export const badge: Custom = async (context, input) => {
  const out = typeof input.out === 'string' ? await outPath(context, input.out) : undefined;
  const made = await makeBadge(context, input.sprint as string | undefined);
  const svg = badgeSvg(made);
  if (out !== undefined) {
    await mkdir(dirname(out), { recursive: true });
    await writePlain(out, svg, input.out as string);
  }
  if (context.globals.json) {
    context.json({ ...made, svg, ...(out !== undefined && { file: out }) });
    return 0;
  }
  if (out === undefined) {
    // The SVG itself, as it is, so a redirect or a pipe gets the file.
    context.io.stdout(svg);
    return 0;
  }
  if (!context.globals.quiet) {
    context.out([
      `Wrote ${slashed(relative(context.io.cwd, out) || out)}: ${made.label}, ${made.value}.`,
    ]);
  }
  return 0;
};
