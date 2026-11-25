/**
 * Watching the pull requests of the board's tickets (D-162). For each ticket in progress or in
 * review that names a pull request, Clara asks GitHub's own `gh` what state it is in and keeps
 * the answer on this machine, so the board shows it. A ticket in review whose pull request is
 * merged is approved, through `ticket.merged`, unless the board turned that off.
 *
 * `clara serve` checks about once a minute while it runs, and `clara sync` once each time.
 * Asking runs gh with fixed arguments and a checked reference (`github/pr.ts`); gh holds the
 * person's sign-in, so Clara holds no token.
 */
import { isClaraError } from '../errors.js';
import { type KnownPullRequest, knownPullRequests, saveKnownPullRequests } from '../github/pr.js';
import { execute, type Session } from '../ops/engine.js';
import { loadBoard } from '../ops/load.js';
import { ticketMerged } from '../ops/prs.js';
import { type GhProgram, readPullRequest } from './gh.js';

/** How often `clara serve` asks: GitHub's limits allow far more, and a minute is soon enough. */
export const PR_WATCH_MS = 60 * 1000;
/** How long after `clara serve` starts it first asks, so starting stays quick. */
const FIRST_CHECK_MS = 3 * 1000;
/** The most pull requests one check asks about, so a large board does not hold gh for minutes. */
const MOST_PER_CHECK = 40;

export interface PrWatchOptions {
  /** The checkout gh runs in. */
  root: string;
  session: Session;
  /** The person at this machine: the approvals are recorded through their session. */
  actor: string;
  env: Record<string, string | undefined>;
  /** GitHub's command line. Default: `gh` from the PATH. */
  gh?: GhProgram;
}

export interface PrCheck {
  /** How many pull requests gh was asked about. */
  asked: number;
  /** What gh said, one for each pull request it answered for. */
  known: KnownPullRequest[];
  /** The tickets a merged pull request approved. */
  approved: string[];
}

const GH: GhProgram = { command: 'gh', args: [] };

/** Asks gh about the pull requests of the tickets in progress and in review, once. */
export async function checkPullRequests(options: PrWatchOptions): Promise<PrCheck> {
  const { session } = options;
  const board = await loadBoard(session.storage);
  const watched = [...board.tickets.values()]
    .filter((ticket) => ticket.pr !== undefined)
    .filter((ticket) => ticket.status === 'in_review' || ticket.status === 'in_progress')
    // Review first: those are the ones a merge approves.
    .sort((a, b) => Number(b.status === 'in_review') - Number(a.status === 'in_review'))
    .slice(0, MOST_PER_CHECK);
  const read = new Date().toISOString();
  const known: KnownPullRequest[] = [];
  const approved: string[] = [];
  for (const ticket of watched) {
    const ref = ticket.pr as string;
    const state = readPullRequest(ref, {
      root: options.root,
      env: options.env,
      gh: options.gh ?? GH,
    });
    if (state === undefined) continue;
    known.push({ ...state, ticket: ticket.id, ref, read });
    if (
      state.state === 'merged' &&
      ticket.status === 'in_review' &&
      board.config.review.merged_pr_approves !== false
    ) {
      try {
        await execute(ticketMerged, session, options.actor, {
          id: ticket.id,
          pr: ref,
          url: state.url,
          ...(state.merged_by !== undefined && { merged_by: state.merged_by }),
        });
        approved.push(ticket.id);
      } catch (error) {
        // Someone approved or moved it in between: the board is right as it is.
        if (!isClaraError(error)) throw error;
      }
    }
  }
  if (session.local !== undefined && watched.length > 0) {
    const asked = new Set(known.map((each) => each.ticket));
    const kept = (await knownPullRequests(session.local)).filter(
      (each) => !asked.has(each.ticket) && board.tickets.get(each.ticket)?.pr === each.ref,
    );
    await saveKnownPullRequests(session.local, [...kept, ...known]);
  }
  return { asked: watched.length, known, approved };
}

/**
 * Checks the pull requests shortly after it starts and then every `every` milliseconds, one
 * check at a time, until stopped. A failure is passed to `onError` and the watch carries on.
 */
export function watchPullRequests(
  options: PrWatchOptions & {
    every?: number;
    onError?: (error: unknown) => void;
    onCheck?: (check: PrCheck) => void;
  },
): { stop(): void } {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const next = (wait: number) => {
    if (stopped) return;
    timer = setTimeout(async () => {
      try {
        const check = await checkPullRequests(options);
        options.onCheck?.(check);
      } catch (error) {
        options.onError?.(error);
      }
      next(options.every ?? PR_WATCH_MS);
    }, wait);
    timer.unref();
  };
  next(FIRST_CHECK_MS);
  return {
    stop() {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}
