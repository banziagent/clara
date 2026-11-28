/**
 * The work mode's second job, `clara github action work --land <folder>` (D-137): it pushes what
 * the agents' job left, and runs no agent itself. It holds the token that can write, so it reads
 * that folder as a stranger's, since an agent told to by a ticket could have written any of it:
 *
 * - the work must have begun on the commit this checkout is at, on the base branch;
 * - git checks every object it takes from the bundle (`transfer.fsckObjects`);
 * - the board's commit has that commit as its one parent, and changes only the board's
 *   records, as plain files: never its configuration or an agent's profile, which say what
 *   runs and how, and never anything outside `.clara`;
 * - each ticket's branch is the one Clara names for it (`clara/APP-12-…`), and its commit
 *   comes after the base branch's.
 *
 * Then each branch is pushed and its pull request opened, and the board is committed as the
 * Actions bot and pushed. When someone pushed first, the board's commit is put on top of their
 * work; when it cannot be, as both changed the same ticket, it goes to a branch of its own for
 * a person to merge, so nothing a run recorded is lost.
 */
import { relative } from 'node:path';
import { CONVERSATIONS_FOLDER } from '../../library/brain/conversation.js';
import { LOG_PATH } from '../../library/brain/wiki.js';
import { openTicketPullRequest, REMOTE } from '../../library/conductor/land.js';
import { redact } from '../../library/conductor/redact.js';
import { isRunBranch } from '../../library/conductor/worktree.js';
import { fail, isClaraError } from '../../library/errors.js';
import {
  ACTIVITY_DIR,
  ARCHIVE_DIR,
  DOCS_DIR,
  IDEA_PATH,
  PLAYBOOKS_DIR,
  RELEASES_DIR,
  SPRINTS_DIR,
  TICKETS_DIR,
  VIEWS_DIR,
} from '../../library/format/paths.js';
import { gitSaid, runGit } from '../../library/git/exec.js';
import { boardName } from '../../library/model/ids.js';
import { ticketReview } from '../../library/ops/context.js';
import { execute } from '../../library/ops/engine.js';
import { loadBoard } from '../../library/ops/load.js';
import { plural } from '../print.js';
import type { Context } from '../run.js';
import { runSync } from '../sync.js';
import {
  type ActionsRun,
  addSummary,
  annotation,
  botIdentity,
  gitCredentials,
  refBranch,
  setOutput,
} from './actions.js';
import { BOARD_REF, type Handoff, readHandoff, ticketRef } from './handoff.js';
import { markdownCode, markdownText } from './markdown.js';
import { EVENTS } from './work.js';

/** How many times the board is put on top of someone else's push before it goes to a branch. */
const ATTEMPTS = 3;
const NETWORK_MS = 120_000;

/** What the board's commit may change, in `.clara`: its records, never what runs or how. */
const RECORDS = new Set([
  TICKETS_DIR,
  ARCHIVE_DIR,
  SPRINTS_DIR,
  RELEASES_DIR,
  ACTIVITY_DIR,
  VIEWS_DIR,
  PLAYBOOKS_DIR,
  DOCS_DIR,
]);

/**
 * The brain notes a hand-in writes (D-171): the chat's note in `conversations/` and the line in
 * `log.md`. They say what the ticket's events already say, so they are records too.
 */
function isHandInNote(inside: string): boolean {
  return (
    inside === LOG_PATH ||
    (inside.startsWith(`${CONVERSATIONS_FOLDER}/`) &&
      inside.endsWith('.md') &&
      inside.split('/').length === 2)
  );
}

interface Opened {
  id: string;
  url: string;
  existed: boolean;
}

interface NotOpened {
  id: string;
  message: string;
}

/** Where the land job keeps what it takes from the bundle. */
const landed = (ref: string): string => ref.replace(/^refs\/clara\//, 'refs/clara/land/');

export async function landMode(
  context: Context,
  run: ActionsRun,
  input: Record<string, unknown>,
): Promise<number> {
  const root = context.place.root;
  const json = context.globals.json;
  const say = (lines: string[]) => {
    if (!json && lines.length > 0) context.out(lines);
  };
  const skip = (why: string, shown: string = why): number => {
    for (const name of ['handed_in', 'opened', 'committed']) setOutput(run, name, '');
    addSummary(run, ['### Clara work', '', markdownText(why)].join('\n'));
    if (json) {
      context.json({
        landed: false,
        why,
        pull_requests: [],
        not_opened: [],
        committed: null,
        branch: null,
      });
    } else {
      context.out([shown]);
    }
    return 0;
  };

  if (!EVENTS.has(run.event)) {
    return skip(
      `Nothing to do: work runs on a schedule, by hand or on a push, not for ${run.event}.`,
    );
  }
  const session = context.session();
  // The board's commit can never change its configuration, so the base branch is this one.
  const base = (await loadBoard(session.storage)).config.conductor.base_branch;
  if (refBranch(run.ref) !== base) {
    return skip(
      `Nothing to do: work runs on ${base}, the board's base branch, and this run is for ${run.ref ?? 'no branch'}.`,
    );
  }
  if (run.token === undefined) {
    const why = 'Nothing was landed: the run has no token to push the work with.';
    return skip(why, annotation('notice', `${why} Pass one as GITHUB_TOKEN.`));
  }
  const dir = typeof input.land === 'string' ? input.land : '';
  if (dir === '') {
    throw fail(
      'INVALID_INPUT',
      '--land needs the folder the work job left its work in.',
      'Write --land "$RUNNER_TEMP/clara-work".',
    );
  }

  const { handoff, bundle } = await readHandoff(dir);
  take(root, handoff, bundle, relative(root, context.place.dir) || '.clara', base);
  if (handoff.board !== null) {
    // The board as the work left it, on the commit this checkout is at: committed below.
    const board = relative(root, context.place.dir) || '.clara';
    const restored = runGit(root, [
      'restore',
      `--source=${handoff.board}`,
      '--staged',
      '--worktree',
      '--',
      board,
    ]);
    if (!restored.ok) {
      throw fail(
        'GIT_ERROR',
        `Git could not take the board's changes: ${gitSaid(restored)}`,
        AGAIN,
      );
    }
  }

  const by =
    (run.actor === undefined ? undefined : boardName(run.actor)) ?? (await context.actor());
  const ghEnv: Record<string, string | undefined> = {
    ...context.io.env,
    GH_TOKEN: run.token,
    GH_HOST: new URL(run.server).host,
  };
  const opened: Opened[] = [];
  const notOpened: NotOpened[] = [];
  for (const { id, branch, commit } of handoff.tickets) {
    const { ticket } = (await execute(ticketReview, session, by, { id })).value;
    if (ticket.pr !== undefined) {
      say([`${id} has its pull request already: ${ticket.pr}`]);
      continue;
    }
    if (!(ticket.status === 'in_review' || ticket.status === 'done')) continue;
    try {
      const pr = await openTicketPullRequest({
        root,
        session,
        env: ghEnv,
        by,
        ...(context.io.gh !== undefined && { gh: context.io.gh() }),
        id,
        branch,
        commit,
        base,
        again: 'Open it by hand from the branch, or run the workflow again.',
        pushEnv: gitCredentials(run),
        closes: true,
      });
      opened.push({ id, ...pr });
      say([`${id}: ${pr.existed ? 'its pull request was open already' : 'opened'} ${pr.url}`]);
    } catch (error) {
      if (!isClaraError(error)) throw error;
      const message = redact(error.message, ghEnv);
      notOpened.push({ id, message });
      say([annotation('error', `${id}'s pull request was not opened: ${message}`)]);
    }
  }

  const pushed = await pushBoard(context, run, base, (line) => say([line]));
  const committed = pushed.branch === null ? pushed.committed : null;
  const ids = handoff.tickets.map((ticket) => ticket.id);
  setOutput(run, 'handed_in', ids.join(' '));
  setOutput(run, 'opened', opened.map((each) => each.url).join(' '));
  setOutput(run, 'committed', committed ?? '');
  addSummary(run, summary(opened, notOpened, pushed, base));

  if (json) {
    context.json({
      landed: true,
      why: null,
      pull_requests: opened,
      not_opened: notOpened,
      committed,
      branch: pushed.branch,
    });
  } else {
    const lines = [
      `${plural(ids.length, 'ticket')} handed in, ${plural(opened.length, 'pull request')} opened.`,
    ];
    if (pushed.branch !== null) {
      lines.push(
        annotation(
          'error',
          `The board could not go on ${base}, as someone changed the same tickets since the work began. Its changes are on the branch ${pushed.branch}: merge it into ${base}.`,
        ),
      );
    } else if (committed !== null) {
      lines.push(`Committed the board as ${committed.slice(0, 7)} and pushed it to ${base}.`);
    }
    context.out(lines);
  }
  // A pull request not opened is work handed in and stranded, and a board on a branch waits for
  // a person: someone has to see both.
  return notOpened.length === 0 && pushed.branch === null ? 0 : 1;
}

const AGAIN = 'Nothing was pushed. Run the workflow again; its work job works the tickets again.';

/**
 * Takes the commits the manifest names from the bundle, and refuses the lot unless each is what
 * the work job writes: see the header. Nothing is pushed until all of them pass.
 */
function take(root: string, handoff: Handoff, bundle: string, board: string, base: string): void {
  const refuse = (why: string) => fail('INVALID_INPUT', `The work cannot be landed: ${why}`, AGAIN);
  const head = runGit(root, ['rev-parse', 'HEAD']).stdout.trim();
  if (handoff.base !== head) {
    throw refuse(
      `it was done on ${handoff.base.slice(0, 7)}, and this checkout of ${base} is at ${head.slice(0, 7)}.`,
    );
  }
  for (const ticket of handoff.tickets) {
    if (ticket.commit === handoff.base) {
      throw refuse(`${ticket.id}'s commit does not come after ${base}'s.`);
    }
  }
  const refs = [
    ...(handoff.board === null ? [] : [{ ref: BOARD_REF, commit: handoff.board }]),
    ...handoff.tickets.map((ticket) => ({ ref: ticketRef(ticket.id), commit: ticket.commit })),
  ];
  if (refs.length === 0) return;
  const fetched = runGit(
    root,
    [
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      bundle,
      ...refs.map(({ ref }) => `+${ref}:${landed(ref)}`),
    ],
    // Git checks every object it takes.
    {
      env: {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'transfer.fsckObjects',
        GIT_CONFIG_VALUE_0: 'true',
      },
    },
  );
  if (!fetched.ok) throw refuse(`git could not take its commits: ${gitSaid(fetched)}`);
  for (const { ref, commit } of refs) {
    if (runGit(root, ['rev-parse', '--verify', landed(ref)]).stdout.trim() !== commit) {
      throw refuse(`the bundle's ${ref} is not the commit its manifest names.`);
    }
  }

  if (handoff.board !== null) {
    const parents = runGit(root, ['rev-list', '--parents', '-n', '1', handoff.board]).stdout;
    if (parents.trim() !== `${handoff.board} ${handoff.base}`) {
      throw refuse("the board's commit is not one commit on top of the base branch's.");
    }
    const diff = runGit(root, ['diff', '--raw', '-z', '--no-renames', handoff.base, handoff.board]);
    if (!diff.ok) throw refuse(`git could not compare the board: ${gitSaid(diff)}`);
    const fields = diff.stdout.split('\0').filter((field) => field !== '');
    for (let at = 0; at < fields.length; at += 2) {
      const mode = (fields[at] as string).split(' ')[1];
      const path = fields[at + 1] ?? '';
      const inside = path.startsWith(`${board}/`) ? path.slice(board.length + 1) : undefined;
      const record =
        inside !== undefined &&
        (inside === IDEA_PATH ||
          RECORDS.has(inside.split('/')[0] as string) ||
          isHandInNote(inside));
      if (!record) throw refuse(`the board's commit changes ${path}, which is not a record.`);
      if (mode !== '100644' && mode !== '000000') {
        throw refuse(`the board's commit makes ${path} a link, a program or a submodule.`);
      }
    }
  }

  const branches = new Set<string>();
  for (const { id, branch, commit } of handoff.tickets) {
    const named = runGit(root, ['check-ref-format', '--branch', branch]);
    if (!isRunBranch(branch, id) || !named.ok || branch === base || branches.has(branch)) {
      throw refuse(`${branch.slice(0, 80)} is not the branch Clara names for ${id}.`);
    }
    branches.add(branch);
    const after = runGit(root, ['merge-base', '--is-ancestor', handoff.base, commit]);
    if (!after.ok) {
      throw refuse(`${id}'s commit does not come after ${base}'s.`);
    }
  }
}

interface Pushed {
  /** The board's commit, or null when the board did not change. */
  committed: string | null;
  /** The branch the board went to when it could not go on the base branch, or null. */
  branch: string | null;
}

/**
 * Commits the board as the Actions bot and pushes it. When someone pushed first, the commit is
 * put on top of their work, the activity logs merging line by line, and pushed again; when it
 * cannot be, it goes to a branch of its own.
 */
async function pushBoard(
  context: Context,
  run: ActionsRun,
  base: string,
  say: (line: string) => void,
): Promise<Pushed> {
  const root = context.place.root;
  const identity = botIdentity();
  const credentials = gitCredentials(run);
  const { committed } = await runSync(context, { pull: false, push: false }, identity);
  if (committed === null) return { committed: null, branch: null };
  const network = { env: credentials, timeout: NETWORK_MS };
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const pushed = runGit(root, ['push', '--quiet', REMOTE, `HEAD:refs/heads/${base}`], network);
    if (pushed.ok)
      return { committed: runGit(root, ['rev-parse', 'HEAD']).stdout.trim(), branch: null };
    if (attempt === ATTEMPTS) break;
    const fetched = runGit(
      root,
      ['fetch', '--quiet', '--no-tags', REMOTE, `refs/heads/${base}`],
      network,
    );
    if (!fetched.ok) break;
    const rebased = runGit(root, ['rebase', '--quiet', 'FETCH_HEAD'], { env: identity });
    if (!rebased.ok) {
      runGit(root, ['rebase', '--abort']);
      say(`The push was refused, and the board's changes clash with what was pushed to ${base}.`);
      break;
    }
    say(
      `The push was refused, as someone pushed first; the board now follows their work (${attempt + 1} of ${ATTEMPTS}).`,
    );
  }
  const head = runGit(root, ['rev-parse', 'HEAD']).stdout.trim();
  const branch = `clara/board-${head.slice(0, 12)}`;
  const kept = runGit(root, ['push', '--quiet', REMOTE, `${head}:refs/heads/${branch}`], network);
  if (!kept.ok) {
    throw fail(
      'GIT_ERROR',
      `The board could not be pushed to ${base}, nor to a branch of its own: ${gitSaid(kept)}`,
      'The pull requests are open; run the workflow again to record them on the board.',
    );
  }
  return { committed: head, branch };
}

function summary(opened: Opened[], notOpened: NotOpened[], pushed: Pushed, base: string): string {
  const lines = ['### Clara work: landed', ''];
  if (opened.length === 0 && notOpened.length === 0) lines.push('No pull request to open.');
  for (const each of opened) {
    lines.push(
      `- ${markdownCode(each.id)}: ${each.existed ? 'its pull request was open already' : 'opened'} ${each.url}`,
    );
  }
  for (const each of notOpened) {
    lines.push(
      `- ${markdownCode(each.id)}'s pull request was not opened: ${markdownText(each.message)}`,
    );
  }
  if (pushed.branch !== null) {
    lines.push(
      '',
      `The board could not go on ${markdownCode(base)}, as someone changed the same tickets since the work began. Its changes are on the branch ${markdownCode(pushed.branch)}: merge it into ${markdownCode(base)}.`,
    );
  } else if (pushed.committed !== null) {
    lines.push(
      '',
      `Committed the board as ${markdownCode(pushed.committed.slice(0, 7))} and pushed it to ${markdownCode(base)}.`,
    );
  }
  return lines.join('\n');
}
