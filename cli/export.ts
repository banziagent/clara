/**
 * `clara export --static` (D12, D-132): the board as a website anyone can read and nobody can
 * change. The web app's own build, copied into a folder of the repository, with a snapshot of
 * the board written into its page. Every reading the page shows is taken now, through the same
 * operations the server runs, so the site shows what `clara serve` would have shown.
 *
 * `clara export --format json|csv|md` (D14): the tickets a query finds, as a file for other
 * tools, printed or written to a file in the repository. `library/export/tickets.ts` writes
 * each format.
 */
import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fail } from '../library/errors.js';
import { type Ask, SNAPSHOT_ELEMENT, takeSnapshot } from '../library/export/snapshot.js';
import { staticPage } from '../library/export/static.js';
import {
  EXPORT_FORMATS,
  type ExportFormat,
  ticketsCsv,
  ticketsJson,
  ticketsMarkdown,
} from '../library/export/tickets.js';
import { boardCommitted, headCommit } from '../library/git/repo.js';
import { loadLog } from '../library/log/log.js';
import type { Config, Ticket } from '../library/model/types.js';
import { execute, type Session } from '../library/ops/engine.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { VERSION } from '../library/version.js';
import { findWebBuild } from '../server/assets.js';
import { forTerminal, jsonForTerminal } from './colour.js';
import { followed, insideRoot, refuseLinks, slashed, within, writePlain } from './inside.js';
import { plural } from './print.js';
import type { Context } from './run.js';
import { boardCheckout } from './where.js';

type Custom = (context: Context, input: Record<string, unknown>) => Promise<number>;

/**
 * Where `--out` points: a folder inside the repository, because Clara writes nowhere else, and
 * outside the board, git's own folder and the build the page comes from. A link out of the
 * repository counts as outside it.
 */
async function outFolder(context: Context, out: string, build: string): Promise<string> {
  const root = context.place.root;
  const path = resolve(context.io.cwd, out);
  const real = await followed(path);
  if (!(await insideRoot(path, root))) {
    throw fail(
      'INVALID_PATH',
      `${out} is outside the repository at ${root}.`,
      'Write the board to a folder inside the repository, such as site.',
    );
  }
  const first = relative(root, path).split(/[\\/]/)[0];
  if (first === '') {
    throw fail(
      'INVALID_PATH',
      `${out} is the repository itself.`,
      'Name a folder in it, such as site.',
    );
  }
  if (first === '.git' || first === '.clara') {
    throw fail(
      'INVALID_PATH',
      `${out} is inside ${first}, which is not Clara's to write a website into.`,
      'Choose a folder of its own, such as site.',
    );
  }
  const source = await followed(build);
  if (within(real, source) || within(source, real)) {
    throw fail(
      'INVALID_PATH',
      `${out} holds the web app's build, which the board is written from.`,
      'Choose a folder of its own, such as site.',
    );
  }
  return path;
}

/**
 * Makes `folder` ready to hold the board. A new or empty folder is used as it is. A folder
 * that holds a board Clara exported before has its page and scripts replaced, and keeps
 * anything else, such as a CNAME file. Any other folder is left alone.
 */
async function makeRoom(folder: string, out: string): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(folder);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return;
    if (code === 'ENOTDIR') {
      throw fail('INVALID_PATH', `${out} is a file.`, 'Name a folder, such as site.');
    }
    throw error;
  }
  if (entries.length === 0) return;
  const page = await readFile(join(folder, 'index.html'), 'utf8').catch(() => '');
  if (!page.includes(`id="${SNAPSHOT_ELEMENT}"`)) {
    throw fail(
      'ALREADY_EXISTS',
      `${out} already holds files, and is not a board Clara exported.`,
      'Choose a new or empty folder, such as site. Clara replaces only a board it wrote there before.',
    );
  }
  // The scripts' names change with every build, so the old ones would stay behind.
  await rm(join(folder, 'assets'), { recursive: true, force: true });
}

/** What `writeStaticBoard` wrote. */
export interface StaticBoard {
  folder: string;
  at: string;
  /** The commit the board is as, or undefined when it has changes not committed. */
  commit: string | undefined;
  /** The checkout's commit, or undefined outside git. */
  head: string | undefined;
  tickets: number;
  events: number;
}

/** Writes the board as a website into `out`, a folder inside the repository. */
export async function writeStaticBoard(context: Context, out: string): Promise<StaticBoard> {
  const build = (context.io.webBuild ?? findWebBuild)();
  if (build === undefined) {
    throw fail(
      'NOT_FOUND',
      'The web app is not built here, so there is no page to write the board into.',
      'Build it with `npm run build`; an installed Clara comes with it built.',
    );
  }
  const folder = await outFolder(context, out, build);

  // Only what the repository holds goes on a public page, so the session leaves out the store
  // on this machine, where runs, plans and undo live.
  const opened = context.session();
  const session: Session = {
    storage: opened.storage,
    env: opened.env,
    ...(opened.repo !== undefined && { repo: opened.repo }),
    ...(opened.cache !== undefined && { cache: opened.cache }),
  };
  const actor = await context.actor();
  const ask: Ask = async (name, asked) => {
    const result = await execute(findOperation(name) as AnyOperation, session, actor, asked);
    // The board's own problems are worth saying here; a reading's caveats are the page's.
    if (name === 'board.get') for (const warning of result.warnings) context.warn(warning);
    return result.value;
  };
  const { events } = await loadLog(session.storage, session.cache?.log);
  // A commit vouches for the board only when the board is as that commit holds it: a commit
  // of the repository its files are in, which for a workspace is the workspace's (D13, 2).
  const checkout = boardCheckout(context.place);
  const committed =
    checkout !== undefined && boardCommitted(checkout.root, checkout.board) === true;
  const head = checkout === undefined ? undefined : headCommit(checkout.root);
  const commit = committed ? head : undefined;
  const snapshot = await takeSnapshot(ask, {
    at: session.env.clock.now().toISOString(),
    commit,
    clara: VERSION,
    events,
  });

  const html = await readFile(join(build, 'index.html'), 'utf8');
  const config = (snapshot.board as { config: Config }).config;
  const page = staticPage(html, snapshot, `${config.name} · Clara`);
  // A link in the folder, kept or not, could carry a write out of the repository.
  await refuseLinks(folder, out);
  await makeRoom(folder, out);
  await mkdir(folder, { recursive: true });
  await cp(build, folder, {
    recursive: true,
    // The build's own records stay with the build, as `clara serve` leaves them unserved.
    filter: (source) => relative(build, source).split(sep)[0] !== '.vite',
  });
  await writePlain(join(folder, 'index.html'), page, join(out, 'index.html'));

  const tickets = Object.keys(snapshot.answers).filter((key) => key.startsWith('ticket.get '));
  return {
    folder,
    at: snapshot.at,
    commit: snapshot.commit,
    head,
    tickets: tickets.length,
    events: snapshot.events.length,
  };
}

const FORMAT_NAMES: Record<ExportFormat, string> = { json: 'JSON', csv: 'CSV', md: 'Markdown' };

/**
 * Where `--out` points for a file of tickets: a file inside the repository, because Clara
 * writes nowhere else, and outside git's own folder and the board's. A link out of the
 * repository counts as outside it.
 */
async function outFile(context: Context, out: string): Promise<string> {
  const root = context.place.root;
  const path = resolve(context.io.cwd, out);
  const inside = relative(root, path);
  if (inside === '') {
    throw fail(
      'INVALID_PATH',
      `${out} is the repository itself.`,
      'Name a file, such as tickets.csv.',
    );
  }
  if (!within(path, root) || !(await insideRoot(path, root))) {
    throw fail(
      'INVALID_PATH',
      `${out} is outside the repository at ${root}.`,
      'Write the tickets to a file inside the repository, such as tickets.csv, or leave out --out to print them.',
    );
  }
  const first = inside.split(/[\\/]/)[0];
  if (first === '.git' || first === '.clara') {
    throw fail(
      'INVALID_PATH',
      `${out} is inside ${first}, which is not Clara's to write an export into.`,
      'Choose a file outside it, such as tickets.csv.',
    );
  }
  return path;
}

/** The tickets `query` finds, in `format`, printed or written to `--out`. */
async function exportTickets(
  context: Context,
  format: ExportFormat,
  input: Record<string, unknown>,
): Promise<number> {
  const out =
    typeof input.out === 'string' && input.out.trim() !== ''
      ? await outFile(context, input.out)
      : undefined;
  const query = typeof input.query === 'string' ? input.query : '';
  const archived = input.archived === true;
  const list = findOperation('ticket.list') as AnyOperation;
  const { tickets } = (await context.call<{ tickets: Ticket[] }>(list, { query, archived })).value;
  let text: string;
  if (format === 'json') text = ticketsJson(tickets);
  else if (format === 'csv') text = ticketsCsv(tickets);
  else {
    const get = findOperation('config.get') as AnyOperation;
    const { config } = (await context.call<{ config: Config }>(get, {})).value;
    const at = context.session().env.clock.now().toISOString();
    text = ticketsMarkdown({ name: config.name, at, tickets });
  }
  if (out === undefined) {
    if (context.globals.json) {
      context.json({ format, tickets: tickets.length, content: text });
      return 0;
    }
    // The file itself, as it is, so a redirect or a pipe gets it whole. A terminal gets it
    // through the same filter as everything else Clara prints, since ticket text is shown,
    // never obeyed; CSV's line ends are kept, not shown as controls.
    if (!context.io.isTTY) context.io.stdout(text);
    else if (format === 'json') context.io.stdout(jsonForTerminal(text));
    else context.io.stdout(text.split('\r\n').map(forTerminal).join('\r\n'));
    return 0;
  }
  // A folder on the way that links out of the repository was refused above, and the file
  // itself is written only as a plain file, never through a link.
  await mkdir(dirname(out), { recursive: true });
  await writePlain(out, text, input.out as string);
  if (context.globals.json) {
    context.json({ file: out, format, tickets: tickets.length });
    return 0;
  }
  if (!context.globals.quiet) {
    const where = slashed(relative(context.io.cwd, out) || out);
    context.out([
      `Wrote ${plural(tickets.length, 'ticket')} to ${where} as ${FORMAT_NAMES[format]}.`,
    ]);
  }
  return 0;
}

export const exportBoard: Custom = async (context, input) => {
  const format = input.format as ExportFormat | undefined;
  if (input.static === true && format !== undefined) {
    throw fail(
      'INVALID_INPUT',
      'clara export takes --static or --format, not both: one writes a website, the other a file of tickets.',
      'Run `clara export --static --out site` for the website, or `clara export --format csv` for the tickets.',
    );
  }
  if (format !== undefined) {
    if (!EXPORT_FORMATS.includes(format)) {
      throw fail(
        'INVALID_INPUT',
        `${String(format)} is not a format clara export writes.`,
        `Choose one of ${EXPORT_FORMATS.join(', ')}.`,
      );
    }
    return exportTickets(context, format, input);
  }
  if (input.static !== true) {
    throw fail(
      'INVALID_INPUT',
      'clara export needs --static to write the board as a website, or --format to write its tickets as a file.',
      'Run `clara export --static --out site`, or `clara export --format csv`.',
    );
  }
  if ((typeof input.query === 'string' && input.query.trim() !== '') || input.archived === true) {
    throw fail(
      'INVALID_INPUT',
      'clara export --static writes the whole board, so it takes no query.',
      'Leave out the query, or use --format to export the tickets it finds.',
    );
  }
  if (typeof input.out !== 'string' || input.out.trim() === '') {
    throw fail(
      'INVALID_INPUT',
      'clara export --static needs a folder to write the website into.',
      'Add --out with a folder inside the repository, as in `clara export --static --out site`.',
    );
  }
  const written = await writeStaticBoard(context, input.out);
  const { folder, at, commit, head, tickets } = written;
  const where = slashed(relative(context.io.cwd, folder) || '.');
  if (context.globals.json) {
    context.json({ folder, at, commit: commit ?? null, tickets, events: written.events });
    return 0;
  }
  if (!context.globals.quiet) {
    const source =
      head === undefined
        ? ''
        : commit === undefined
          ? ', with changes not committed yet'
          : `, at commit ${commit.slice(0, 7)}`;
    context.out([
      `Wrote the board to ${where}: ${plural(tickets, 'ticket')}, as it stands at ${at}${source}.`,
      'Publish the folder as it is: the page asks nothing of the network, and nobody can change the board from it.',
    ]);
  }
  return 0;
};
