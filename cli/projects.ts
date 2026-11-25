/**
 * Every Clara project on this machine (D-166), the one used last first, each summed up as its
 * own board says, read as the person asking: how many tickets are in each status, the active
 * sprint, and how many wait for them.
 *
 * A command that reads a board marks it under `CLARA_HOME/projects/`, renewed at most once an
 * hour (cli/cache.ts), and a board read before there were marks is found from its cache under
 * `CLARA_HOME/cache/` (D-042). Both name the board's folder; a folder since deleted is left
 * out. Deleting either only empties the list until each project's next command.
 */
import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Env } from '../library/env.js';
import { fail, isClaraError } from '../library/errors.js';
import type { Status } from '../library/model/types.js';
import { claraHome } from '../library/node/home.js';
import type { Card } from '../library/ops/board.js';
import { execute } from '../library/ops/engine.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { diskStorage } from '../library/storage/fs.js';
import { type Context, contextIn } from './run.js';

/** A board the CLI has read here: its `.clara` folder, and when a command last read it. */
export interface KnownBoard {
  board: string;
  root: string;
  used: string;
}

export interface ProjectCard extends KnownBoard {
  key: string;
  name: string;
  /** How many live tickets are in each status. */
  tickets: Record<Status, number>;
  /** The active sprint, by name, if there is one. */
  sprint?: string;
  /** Questions to answer and work to review, for the person asking. */
  needs_you: number;
  /** Set when the board could not be read; the counts are then zero. */
  problem?: { code: string; message: string; hint: string };
}

/** A mark or a cache file names its board first; this much of it is enough to find the name. */
const HEAD_BYTES = 4096;
const BOARD_FIELD = /"board":("(?:[^"\\]|\\.)*")/;

function headOf(path: string): string {
  const handle = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const read = readSync(handle, buffer, 0, HEAD_BYTES, 0);
    return buffer.subarray(0, read).toString('utf8');
  } finally {
    closeSync(handle);
  }
}

/** Every board the CLI has read on this machine whose folder is still there, newest first. */
export function knownBoards(env: Record<string, string | undefined>): KnownBoard[] {
  const found = new Map<string, number>();
  for (const folder of ['projects', 'cache']) {
    const dir = join(claraHome(env), folder);
    let names: string[];
    try {
      names = readdirSync(dir).filter((name) => name.endsWith('.json'));
    } catch {
      continue;
    }
    for (const name of names) {
      try {
        const path = join(dir, name);
        const match = BOARD_FIELD.exec(headOf(path));
        if (match?.[1] === undefined) continue;
        const board = JSON.parse(match[1]) as unknown;
        if (typeof board !== 'string' || basename(board) !== '.clara') continue;
        if (!statSync(board).isDirectory()) continue;
        const used = statSync(path).mtimeMs;
        found.set(board, Math.max(used, found.get(board) ?? 0));
      } catch {
        // A file being written, or a board since deleted: it is simply not listed.
      }
    }
  }
  return [...found]
    .sort(([a, at], [b, bt]) => bt - at || a.localeCompare(b))
    .map(([board, used]) => ({ board, root: dirname(board), used: new Date(used).toISOString() }));
}

const EMPTY: Record<Status, number> = {
  backlog: 0,
  todo: 0,
  in_progress: 0,
  blocked: 0,
  in_review: 0,
  done: 0,
};

interface Inbox {
  blocked: { id: string }[];
  review: { id: string }[];
}

/** One project summed up as its board says, read as `actor`. */
export async function projectCard(
  known: KnownBoard,
  actor: string,
  env: Env,
): Promise<ProjectCard> {
  const session = { storage: diskStorage(known.board), env };
  const run = async <O>(name: string): Promise<O> =>
    (await execute(findOperation(name) as AnyOperation, session, actor, {})).value as O;
  try {
    const board = await run<{
      config: { key: string; name: string };
      tickets: Card[];
      sprints: { name: string; status: string }[];
    }>('board.get');
    const inbox = await run<Inbox>('activity.inbox');
    const tickets = { ...EMPTY };
    for (const ticket of board.tickets) {
      tickets[ticket.status] += 1;
    }
    const sprint = board.sprints.find((each) => each.status === 'active')?.name;
    return {
      ...known,
      key: board.config.key,
      name: board.config.name,
      tickets,
      ...(sprint !== undefined && { sprint }),
      needs_you: new Set([...inbox.blocked, ...inbox.review].map((ticket) => ticket.id)).size,
    };
  } catch (error) {
    if (!isClaraError(error)) throw error;
    return {
      ...known,
      key: '',
      name: basename(known.root),
      tickets: { ...EMPTY },
      needs_you: 0,
      problem: { code: error.code, message: error.message, hint: error.hint },
    };
  }
}

/** Every project on this machine, summed up, newest first. */
export async function projectCards(
  env: Record<string, string | undefined>,
  actor: string,
  clock: Env,
): Promise<ProjectCard[]> {
  return Promise.all(knownBoards(env).map((known) => projectCard(known, actor, clock)));
}

/** How long ago, in words, no finer than the hour a mark is renewed in. */
function ago(iso: string, now: number): string {
  const hours = Math.floor(Math.max(0, now - Date.parse(iso)) / 3_600_000);
  if (hours < 1) return 'used in the last hour';
  if (hours < 48) return `used ${hours} h ago`;
  return `used ${Math.floor(hours / 24)} days ago`;
}

/**
 * `clara projects`: every Clara project on this machine, newest first. With `--open`, the
 * board here, or the one used last, opens in the browser at the list, where each project opens.
 */
export async function runProjects(
  context: Context,
  input: Record<string, unknown>,
): Promise<number> {
  const { systemEnv } = await import('../library/env.js');
  const env = context.io.env;
  if (input.open === true) {
    const here = context.place.exists ? context.place.root : knownBoards(env)[0]?.root;
    if (here === undefined) {
      throw fail(
        'NO_BOARD',
        'This machine has no Clara project yet.',
        'Run `clara init` in a repository to start one; it is listed from then on.',
      );
    }
    const { runServe } = await import('./serve.js');
    const other = context.place.exists ? context : contextIn(context, here);
    try {
      return await runServe(other, { ...input, to: 'projects' });
    } finally {
      if (other !== context) await other.finish();
    }
  }
  const cards = await projectCards(env, await context.actor(), context.io.clock ?? systemEnv());
  if (context.globals.json) {
    context.json({ projects: cards });
    return 0;
  }
  const p = context.printer.paint;
  if (cards.length === 0) {
    context.out([
      'No Clara project on this machine yet.',
      `Run ${p.bold('clara init')} in a repository to start one; it is listed from then on.`,
    ]);
    return 0;
  }
  const now = Date.now();
  const lines: string[] = [];
  for (const card of cards) {
    if (lines.length > 0) lines.push('');
    lines.push(
      `${card.key === '' ? '' : `${p.bold(card.key)}  `}${card.name}  ${p.dim(ago(card.used, now))}`,
    );
    lines.push(`  ${p.dim(card.root)}`);
    if (card.problem !== undefined) {
      lines.push(`  ${p.red('cannot be read')}  ${card.problem.message}`);
      continue;
    }
    const t = card.tickets;
    const counts = (
      [
        ['in_progress', 'in progress'],
        ['blocked', 'blocked'],
        ['in_review', 'in review'],
        ['todo', 'to do'],
        ['backlog', 'in the backlog'],
        ['done', 'done'],
      ] as const
    )
      .filter(([status]) => t[status] > 0)
      .map(([status, words]) => `${t[status]} ${words}`);
    const sprint = card.sprint === undefined ? '' : `; sprint ${card.sprint}`;
    lines.push(`  ${counts.length === 0 ? 'No tickets yet' : counts.join(', ')}${sprint}`);
    if (card.needs_you > 0) lines.push(`  ${p.yellow(`${card.needs_you} need you`)}`);
  }
  lines.push('', p.dim(`Open them all in the browser with ${p.bold('clara projects --open')}.`));
  context.out(lines);
  return 0;
}
