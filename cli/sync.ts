/**
 * `clara sync` (D12, D-129): pull, let the board follow the repository, commit the board, and
 * push when asked. Git runs with fixed arguments in the checkout that holds the board. Pulling
 * only ever fast-forwards, committing takes only `.clara`, whatever else is staged, and nothing
 * is pushed without `--push`. Git's hooks run as usual, with `CLARA_SYNCING` set, so Clara's own
 * hooks know the commit and the pull are sync's and do not start another.
 */
import { checkPullRequests } from '../library/conductor/pr-watch.js';
import { fail } from '../library/errors.js';
import { type GitRan, gitSaid, runGit } from '../library/git/exec.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import type { LinkedCommit } from '../library/rules/sync.js';
import { plural } from './print.js';
import type { Context } from './run.js';
import { boardCheckout } from './where.js';

type Custom = (context: Context, input: Record<string, unknown>) => Promise<number>;

/** How long a pull or a push may take before it is given up as a remote that does not answer. */
const NETWORK_MS = 120_000;
/** What sync's own git commands carry, so Clara's hooks leave them alone (D-130). */
export const SYNCING = { CLARA_SYNCING: '1' };

interface Synced {
  dry_run: boolean;
  tickets: {
    id: string;
    commits: LinkedCommit[];
    branches: string[];
    landed: string[];
    closed?: { from: string; commit: string; merge?: string; by: string };
  }[];
}

const short = (sha: string) => sha.slice(0, 7);

function git(
  root: string,
  args: readonly string[],
  timeout?: number,
  env: Record<string, string> = {},
): GitRan {
  return runGit(root, args, {
    env: { ...env, ...SYNCING },
    ...(timeout !== undefined && { timeout }),
  });
}

/**
 * Whether git tracks changes outside the board here, staged or not. A pull carries the board's
 * own waiting changes across, but never stashes a person's work to do it.
 */
function workOutside(root: string, board: string): boolean {
  const ran = git(root, [
    'status',
    '--porcelain',
    '--untracked-files=no',
    '--',
    '.',
    `:(exclude)${board}`,
  ]);
  return !ran.ok || ran.stdout.trim() !== '';
}

/** Files git left with conflicts in them. */
function conflicted(root: string): string[] {
  const ran = git(root, ['diff', '--name-only', '--diff-filter=U']);
  return ran.ok ? ran.stdout.split('\n').filter((line) => line !== '') : [];
}

/** The branch the checkout tracks, as `origin/main`, or undefined when it tracks none. */
function upstream(root: string): string | undefined {
  const ran = git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
  const name = ran.stdout.trim();
  return ran.ok && name !== '' ? name : undefined;
}

/**
 * Pulls the checkout from the branch it tracks, fast-forward only (D12). The board's own waiting
 * changes are carried across; a person's work outside the board is never stashed, and git
 * refuses the pull when that work is in its way. `clara sync` and the board's Refresh share it.
 */
export function fastForward(
  root: string,
  board: string,
  from: string,
  env: Record<string, string> = {},
): void {
  // The board's changes from earlier commands wait uncommitted, and the pulled commits may
  // change the same files: git stashes them, pulls and puts them back, merging the activity log
  // line by line.
  const carry = workOutside(root, board) ? [] : ['--autostash'];
  const ran = git(root, ['pull', '--ff-only', ...carry, '--quiet'], NETWORK_MS, env);
  if (!ran.ok) {
    throw fail(
      'GIT_ERROR',
      `Pulling from ${from} failed: ${gitSaid(ran)}`,
      'Clara only ever fast-forwards. When this branch and its upstream have both moved, merge or rebase as you usually do, then run `clara sync` again; `--no-pull` syncs what is here.',
    );
  }
  const clashes = conflicted(root);
  if (clashes.length > 0) {
    throw fail(
      'GIT_ERROR',
      `Pulled from ${from}, but the board's waiting changes and the pulled ones both changed ${clashes.slice(0, 5).join(', ')}.`,
      "Git kept the board's changes in its stash and marked the conflicts in those files. Settle each one, `git add` it, run `git stash drop`, then `clara sync` again.",
    );
  }
}

/** Pulls for the board's Refresh button: what `clara sync` pulls, and nothing else. */
export function boardPuller(root: string, board = '.clara') {
  return (): { pulled: boolean; from?: string; note: string } => {
    const from = upstream(root);
    if (from === undefined) {
      return { pulled: false, note: 'Nothing to pull: this branch tracks no remote branch.' };
    }
    fastForward(root, board, from);
    return { pulled: true, from, note: `Pulled from ${from}.` };
  };
}

/** One line per ticket, as the commit message's body and the terminal show it. */
function ticketLine(ticket: Synced['tickets'][number]): string {
  const parts: string[] = [];
  if (ticket.closed !== undefined) {
    parts.push(
      `done, merged by ${ticket.closed.by} in ${short(ticket.closed.merge ?? ticket.closed.commit)}`,
    );
  }
  if (ticket.commits.length > 0) parts.push(`${plural(ticket.commits.length, 'commit')} linked`);
  if (ticket.branches.length > 0) {
    parts.push(
      `${ticket.branches.length === 1 ? 'branch' : 'branches'} ${ticket.branches.join(', ')}`,
    );
  }
  if (parts.length === 0) parts.push('a closing commit seen on the base branch');
  return `${ticket.id}: ${parts.join('; ')}`;
}

/** The commit message: what sync recorded first, then anything else the board had waiting. */
export function syncMessage(synced: Synced): string {
  const closed = synced.tickets.filter((ticket) => ticket.closed !== undefined);
  const linked = synced.tickets.filter(
    (ticket) => ticket.commits.length + ticket.branches.length > 0,
  );
  let subject = 'clara: board changes';
  if (closed.length > 0) {
    const ids = closed.map((ticket) => ticket.id);
    subject = `clara: sync, ${ids.length <= 3 ? ids.join(', ') : `${ids.length} tickets`} done`;
  } else if (linked.length > 0) {
    subject = `clara: sync, links on ${linked.length <= 3 ? linked.map((ticket) => ticket.id).join(', ') : `${linked.length} tickets`}`;
  } else if (synced.tickets.length > 0) {
    subject = 'clara: sync';
  }
  const body = synced.tickets.map(ticketLine);
  return body.length === 0 ? subject : `${subject}\n\n${body.join('\n')}`;
}

/** What a sync did, for the command to say and for the GitHub Action to go on from. */
export interface SyncOutcome {
  synced: Synced;
  /** The remote branch pulled from, or null. */
  pulled: string | null;
  /** The commit the board was committed as, or null. */
  committed: string | null;
  /** The remote branch pushed to, or null. */
  pushed: string | null;
  /** Whether this checkout is the board's own, not a linked worktree. */
  own: boolean;
  /** What a person is told before the tickets, about the pull. */
  notes: string[];
}

export interface SyncInput {
  dry_run?: boolean;
  pull?: boolean;
  commit?: boolean;
  push?: boolean;
}

/**
 * Board changes a caller makes after the pull and before the commit, such as the Action's
 * routines: the commit carries them, under the subject and lines given.
 */
export type AfterPull = () => Promise<{ subject: string; lines: string[] } | undefined>;

/**
 * Pulls, applies the merge rules, commits the board and pushes, as asked. `env` is added to
 * the pull's, the commit's and the push's environment, as the GitHub Action's identity is;
 * `credentials` only to the pull's and the push's, the two that reach the remote, so no hook
 * that runs on a commit sees a token. A push git refuses throws GIT_ERROR whose details name
 * the commit sync made, so a caller can take it back and sync again.
 */
export async function runSync(
  context: Context,
  input: SyncInput,
  env: Record<string, string> = {},
  credentials: Record<string, string> = {},
  afterPull?: AfterPull,
): Promise<SyncOutcome> {
  const remote = { ...env, ...credentials };
  const p = context.printer.paint;
  const dryRun = input.dry_run === true;
  // The board is committed where its files are: in this repository, or in the repository the
  // workspace is in (D13, 2). A workspace in no repository is plain files, with nothing to pull,
  // commit or push.
  const checkout = boardCheckout(context.place);
  const root = checkout?.root ?? context.place.root;
  // In a linked worktree a `.clara` board is the main checkout's, and so is its branch: sync
  // leaves pulling, committing and pushing there to whoever works in it. A workspace's
  // repository is no checkout's, so it is synced from any of them.
  const own =
    checkout !== undefined &&
    (context.place.worktree === undefined || context.place.workspace !== undefined);
  const notes: string[] = [];
  const board = checkout?.board ?? '.clara';
  if (checkout === undefined && !dryRun) {
    notes.push(
      p.dim(
        `The workspace at ${context.place.workspace?.workspace.dir} is in no git repository: its boards are files, with nothing to pull, commit or push.`,
      ),
    );
  }

  let pulled: string | null = null;
  if (!dryRun && own && input.pull !== false) {
    const from = upstream(root);
    if (from === undefined) {
      notes.push(p.dim('Nothing to pull: this branch tracks no remote branch.'));
    } else {
      fastForward(root, board, from, remote);
      pulled = from;
      notes.push(`Pulled from ${from}.`);
    }
  }

  const before = dryRun ? undefined : await afterPull?.();
  const op = findOperation('sync.apply') as AnyOperation;
  const synced = (await context.call<Synced>(op, dryRun ? { dry_run: true } : {})).value;

  // What GitHub says of the tickets' pull requests, and a merged one approves its ticket
  // (D-162). Not from the git hooks, which never pull: asking GitHub would slow each commit.
  if (!dryRun && input.pull !== false) {
    const checked = await checkPullRequests({
      root,
      session: context.session(),
      actor: await context.person(),
      env: context.io.env,
      ...(context.io.gh !== undefined && { gh: context.io.gh() }),
    });
    const merged = checked.approved;
    if (merged.length > 0) {
      notes.push(
        `Approved ${merged.join(', ')}: ${merged.length === 1 ? 'its pull request was' : 'their pull requests were'} merged on GitHub.`,
      );
    }
  }

  let committed: string | null = null;
  if (!dryRun && own && input.commit !== false) {
    const status = git(root, ['status', '--porcelain', '--untracked-files=all', '--', board]);
    if (status.ok && status.stdout.trim() !== '') {
      const message =
        before === undefined
          ? syncMessage(synced)
          : [before.subject, '', ...before.lines, ...synced.tickets.map(ticketLine)].join('\n');
      const added = git(root, ['add', '--all', '--', board]);
      const made = added.ok
        ? git(root, ['commit', '--quiet', '-m', message, '--', board], undefined, env)
        : added;
      if (!made.ok) {
        throw fail(
          'GIT_ERROR',
          `Committing the board failed: ${gitSaid(made)}`,
          `The board's changes are in ${board}, not committed. Fix what git says, then run \`clara sync\` again.`,
        );
      }
      committed = git(root, ['rev-parse', 'HEAD']).stdout.trim();
    }
  }

  let pushed: string | null = null;
  if (!dryRun && own && input.push === true) {
    const to = upstream(root);
    if (to === undefined) {
      throw fail(
        'GIT_ERROR',
        'There is nowhere to push: this branch tracks no remote branch.',
        'Push it once yourself with `git push -u origin <branch>`, then `clara sync --push` pushes there.',
      );
    }
    const ran = git(root, ['push', '--quiet'], NETWORK_MS, remote);
    if (!ran.ok) {
      throw fail(
        'GIT_ERROR',
        `Pushing to ${to} failed: ${gitSaid(ran)}`,
        'When someone pushed first, run `clara sync --push` again: it pulls their work before it pushes.',
        { stage: 'push', committed },
      );
    }
    pushed = to;
  }
  return { synced, pulled, committed, pushed, own, notes };
}

export const sync: Custom = async (context, input) => {
  const p = context.printer.paint;
  const human = !context.globals.json && !context.globals.quiet;
  const dryRun = input.dry_run === true;
  const checkout = boardCheckout(context.place);
  const board = checkout?.board ?? '.clara';
  const { synced, pulled, committed, pushed, own, notes } = await runSync(context, input);
  const root = checkout?.root ?? context.place.root;
  const lines = [...notes];

  if (context.globals.json) {
    context.json({ ...synced, pulled, committed, pushed });
    return 0;
  }
  if (!human) return 0;
  if (synced.tickets.length === 0) {
    lines.push('Nothing new: the board already follows the repository.');
  } else {
    if (dryRun) lines.push(p.bold('Sync would record:'));
    for (const ticket of synced.tickets) lines.push(`  ${ticketLine(ticket)}`);
  }
  if (committed !== null) {
    lines.push(
      context.place.workspace === undefined
        ? `Committed the board as ${short(committed)}.`
        : `Committed the board as ${short(committed)} in the workspace's repository, ${root}.`,
    );
  }
  if (pushed !== null) lines.push(`Pushed to ${pushed}.`);
  if (!own && !dryRun && checkout !== undefined && context.place.worktree !== undefined) {
    lines.push(
      p.dim(`The board is in the main checkout at ${root}: commit and push it from there.`),
    );
  } else if (committed === null && !dryRun && input.commit === false) {
    lines.push(p.dim(`Left the board's changes in ${board} uncommitted, as asked.`));
  }
  if (dryRun) lines.push(p.dim('Nothing was recorded. Run clara sync to record it.'));
  context.out(lines);
  return 0;
};
