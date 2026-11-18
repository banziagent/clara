/**
 * The Action's `sync` mode (D12, D-133), on pushes to the base branch: the merge rules
 * applied by `clara sync` (D-129), and the board committed and pushed as the Actions bot.
 *
 * Two guards keep it from feeding itself. It does nothing when the commit it was started for
 * is the board commit it made itself; and a push made with the run's own token starts no
 * workflow, which GitHub guarantees. When someone pushes between the checkout and the push,
 * the board commit is dropped, their work pulled, and the rules applied again, a few times at
 * most. The workflow's `concurrency` group keeps two runs from racing in the first place.
 */
import { relative } from 'node:path';
import { isClaraError } from '../../library/errors.js';
import { runGit } from '../../library/git/exec.js';
import { loadBoard } from '../../library/ops/load.js';
import { isBoardCommit } from '../../library/rules/sync.js';
import { plural } from '../print.js';
import type { Context } from '../run.js';
import { runSync, type SyncOutcome } from '../sync.js';
import {
  ACTIONS_BOT,
  type ActionsRun,
  addSummary,
  annotation,
  botIdentity,
  gitCredentials,
  refBranch,
  setOutput,
} from './actions.js';
import { markdownCode } from './markdown.js';

/** How many times the board is synced again after someone else pushed first. */
const ATTEMPTS = 3;

interface Head {
  sha: string;
  email: string;
  message: string;
}

function head(root: string): Head | undefined {
  const ran = runGit(root, ['log', '-1', '-z', '--format=%H%x00%ae%x00%B']);
  if (!ran.ok) return undefined;
  const [sha = '', email = '', message = ''] = ran.stdout.split('\0');
  return { sha, email, message };
}

/** Whether `git push` failed after sync made a commit, so the commit can be taken back. */
function pushRefused(error: unknown): string | undefined {
  if (!isClaraError(error) || error.code !== 'GIT_ERROR') return undefined;
  const details = error.details as { stage?: unknown; committed?: unknown } | undefined;
  return details?.stage === 'push' && typeof details.committed === 'string'
    ? details.committed
    : undefined;
}

/**
 * Pulls, applies the merge rules, commits the board as the Actions bot and pushes it, trying
 * again when someone pushed first. The commit refused is Clara's alone and the checkout is the
 * run's, so it is taken back: `drop` throws its changes away, as sync makes them again from
 * the repository; `keep` leaves them in the checkout, for changes nothing could make again,
 * such as what the work mode's runs did to the board. The next attempt pulls their work first.
 */
export async function syncAndPush(
  context: Context,
  run: ActionsRun,
  say: (line: string) => void,
  refused: 'drop' | 'keep',
): Promise<{ outcome: SyncOutcome; attempts: number }> {
  const root = context.place.root;
  const identity = botIdentity();
  const credentials = gitCredentials(run);
  let attempts = 0;
  for (;;) {
    attempts += 1;
    try {
      return { outcome: await runSync(context, { push: true }, identity, credentials), attempts };
    } catch (error) {
      const committed = pushRefused(error);
      if (committed === undefined || attempts >= ATTEMPTS) throw error;
      if (head(root)?.sha !== committed) throw error;
      const back = runGit(root, [
        'reset',
        refused === 'drop' ? '--hard' : '--soft',
        '--quiet',
        'HEAD~1',
      ]);
      if (!back.ok) throw error;
      say(
        `The push was refused, as someone pushed first; syncing again (${attempts + 1} of ${ATTEMPTS}).`,
      );
    }
  }
}

export async function syncMode(context: Context, run: ActionsRun): Promise<number> {
  const root = context.place.root;
  // Said as it happens, so a run that fails in the end still shows what it tried.
  const say = (line: string) => {
    if (!context.globals.json) context.out([line]);
  };
  const skip = (why: string): number => {
    setOutput(run, 'committed', '');
    setOutput(run, 'closed', '');
    if (!context.globals.json) context.out([why]);
    else {
      context.json({
        synced: false,
        why,
        committed: null,
        pushed: null,
        closed: [],
        tickets: [],
        attempts: 0,
      });
    }
    return 0;
  };

  const base = (await loadBoard(context.session().storage)).config.conductor.base_branch;
  const branch = refBranch(run.ref);
  if (branch !== base) {
    return skip(
      `Nothing to do: sync runs on pushes to ${base}, the board's base branch, and this run is for ${run.ref ?? 'no branch'}.`,
    );
  }
  const tip = head(root);
  if (tip !== undefined && tip.email === ACTIONS_BOT.email && isBoardCommit(tip.message)) {
    return skip(`Nothing to do: ${tip.sha.slice(0, 7)} is the board commit sync made itself.`);
  }
  if (runGit(root, ['rev-parse', '--is-shallow-repository']).stdout.trim() === 'true') {
    say(
      annotation(
        'warning',
        'This checkout is shallow, so sync reads only the commits it has and can miss a ticket a pushed commit closes. Check out with `fetch-depth: 0`.',
      ),
    );
  }

  const { outcome, attempts } = await syncAndPush(context, run, say, 'drop');

  const closed = outcome.synced.tickets.flatMap((ticket) =>
    ticket.closed === undefined ? [] : [{ id: ticket.id, by: ticket.closed.by }],
  );
  setOutput(run, 'committed', outcome.committed ?? '');
  setOutput(run, 'closed', closed.map((ticket) => ticket.id).join(' '));
  const board = relative(root, context.place.dir).split('\\').join('/') || '.clara';
  const summary = ['### Clara sync', ''];
  if (outcome.committed === null) {
    summary.push('Nothing new: the board already follows the repository.');
  } else {
    summary.push(
      `Committed the board as ${markdownCode(outcome.committed.slice(0, 7))} and pushed it to ${markdownCode(base)}.`,
    );
    if (closed.length > 0) {
      summary.push(
        '',
        ...closed.map(
          (ticket) =>
            `- ${markdownCode(ticket.id)} is done, credited to ${markdownCode(ticket.by)}.`,
        ),
      );
    }
    const linked = outcome.synced.tickets.length - closed.length;
    if (linked > 0) {
      summary.push(
        '',
        `${plural(linked, 'other ticket')} gained links to commits or branches in ${markdownCode(board)}.`,
      );
    }
  }
  addSummary(run, summary.join('\n'));

  if (context.globals.json) {
    context.json({
      synced: true,
      why: null,
      committed: outcome.committed,
      pushed: outcome.pushed,
      closed,
      tickets: outcome.synced.tickets,
      attempts,
    });
    return 0;
  }
  const log: string[] = [];
  if (outcome.committed === null) {
    log.push('Nothing new: the board already follows the repository.');
  } else {
    for (const ticket of closed) log.push(`${ticket.id} is done, credited to ${ticket.by}.`);
    log.push(`Committed the board as ${outcome.committed.slice(0, 7)} and pushed it to ${base}.`);
  }
  context.out(log);
  return 0;
}
