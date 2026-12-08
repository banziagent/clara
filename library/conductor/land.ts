/**
 * Landing approved work (D9, D-105). The board's `conductor.on_approve` says where it goes:
 * `pr` pushes the ticket's branch and opens a pull request with a body made from the ticket,
 * using GitHub's own `gh`; `merge` merges the branch into the base branch in the main
 * checkout, when that checkout is on the base branch and clean; `none` leaves it where it is.
 *
 * Landing is a person's act. It pushes with their git and opens the pull request with their
 * `gh`, so Clara never holds a token, and it runs only when a person approves, or when a run
 * a person started is approved by the board's checks. An agent's approval never lands.
 *
 * Under `conductor.land_per: epic` (D-179), a ticket of an epic lands on the epic's branch,
 * `clara/epic/<id>`, by a merge that needs no checkout of it, and the epic lands on the base
 * branch as one pull request (or one merge) once its last ticket is in.
 *
 * `planLanding` checks everything it can before anything changes and refuses with
 * LAND_BLOCKED, so a person can fix the cause and approve again. Once the approval is
 * recorded, `land` does the work; a failure then is LAND_FAILED, and approving the done
 * ticket again lands it.
 */
import { spawnSync } from 'node:child_process';
import { fail, isClaraError } from '../errors.js';
import {
  hasRemote,
  mergeBranch,
  mergeConflicts,
  mergeIntoBranch,
  pushBranch,
} from '../git/branch.js';
import { currentBranch, uncommittedFiles } from '../git/repo.js';
import {
  baseCommit,
  branchExists,
  branchTip,
  commitsAhead,
  createBranch,
  deleteBranch,
  listWorktrees,
  worktreeAt,
} from '../git/worktree.js';
import type { PullRequestState } from '../github/pr.js';
import { epicBranch, landingEpic } from '../model/landing.js';
import type { Config, Ticket } from '../model/types.js';
import { BRANCH } from '../model/values.js';
import { type TicketReview, ticketReview } from '../ops/context.js';
import { execute, type Session } from '../ops/engine.js';
import { loadBoard } from '../ops/load.js';
import { ticketUpdate } from '../ops/tickets.js';
import { ticketComment } from '../ops/workflow.js';
import { epicChildren } from '../rules/epics.js';
import { mergePullRequest, readPullRequest } from './gh.js';
import { redact } from './redact.js';
import { closeWorktree, isRunBranch, worktreeFolder } from './worktree.js';

/** A program and the arguments before Clara's own, so tests can stand in for `gh`. */
export interface Program {
  command: string;
  args: readonly string[];
}

export const GH: Program = { command: 'gh', args: [] };

/** The remote a pull request's branch is pushed to. */
export const REMOTE = 'origin';

/** How long `gh` may take to open a pull request. */
const GH_TIMEOUT_MS = 120_000;
/** How long `gh --version` may take. A real gh answers at once; this guards against a hang, on a busy machine too. */
const GH_PROBE_TIMEOUT_MS = 30_000;

/** The most of the ticket's description a pull request's body carries. */
const DESCRIPTION_CAP = 6_000;

export interface LandOptions {
  /** The main checkout. */
  root: string;
  /** CLARA_HOME, where the ticket's worktree is. */
  home: string;
  session: Session;
  env: Record<string, string | undefined>;
  /** The person landing the work: the pull request and the merge are theirs. */
  by: string;
  ticket: string;
  /** GitHub's command line. Default: `gh` from the PATH. */
  gh?: Program;
}

/**
 * The ticket's branch, the commit of it that lands, the branch it lands on, and how many
 * commits it brings.
 */
interface Landing {
  id: string;
  branch: string;
  /** The commit handed in, which the branch is at; only it and what it is built on land. */
  commit: string;
  base: string;
  commits: number;
}

/**
 * Nothing to land, and why. `expected` is false when no one would have looked for a landing:
 * the board asks for none, or the ticket names no branch, as when a person worked on it.
 */
export interface NoLanding {
  how: 'none';
  why: string;
  expected: boolean;
}

/** The ticket's own pull request, open on GitHub, merged at the commit that was handed in (D-162). */
interface PullRequestMerge {
  how: 'pr-merge';
  id: string;
  pr: PullRequestState;
  /** The commit the pull request's branch must still be at. */
  head: string;
}

/**
 * A ticket of an epic under `land_per: epic` (D-179): merged into the epic's branch, which is
 * the plan's `base`. The branch is made at `from` when it is missing.
 */
interface EpicMerge extends Landing {
  how: 'epic';
  epic: string;
  /** Where the epic's branch is, or the base branch it starts from when it is not made yet. */
  from: string;
  /** A checkout that has the epic's branch checked out, which the merge happens in. */
  checkout?: string;
  /** Whether the epic's branch is pushed after: under `on_approve: pr`, with a remote. */
  push: boolean;
}

export type LandingPlan =
  | NoLanding
  | ({ how: 'pr' } & Landing)
  | ({ how: 'merge' } & Landing)
  | PullRequestMerge
  | EpicMerge;

export type Landed =
  | NoLanding
  | {
      how: 'pr';
      branch: string;
      url: string;
      /** gh found a pull request open for the branch already, and Clara used it. */
      existed: boolean;
      /** What tidying up after landing could not do; the work is landed all the same. */
      left?: string;
    }
  | {
      how: 'merge';
      branch: string;
      base: string;
      commit: string;
      /** Whether Clara deleted the branch: only a branch it made for the ticket. */
      deleted: boolean;
      left?: string;
    }
  | {
      how: 'pr-merge';
      url: string;
      number: number;
    }
  | {
      how: 'epic';
      branch: string;
      epic: string;
      /** The epic's branch it was merged into. */
      target: string;
      commit: string;
      deleted: boolean;
      /** Whether the epic's branch was pushed. */
      pushed: boolean;
      /** How the epic itself landed, when this was its last ticket. */
      landed?: Landed;
      left?: string;
    };

function blocked(message: string, hint: string, details?: Record<string, unknown>): never {
  throw fail('LAND_BLOCKED', message, hint, details);
}

const SWITCH_MODE =
  'Or change what approval does with `clara config conductor.on_approve merge` (or `none`).';

/**
 * What landing the ticket would do, checked against the repository as it is now. Refuses with
 * LAND_BLOCKED when it could not be done, before anything changes.
 */
export async function planLanding(options: LandOptions): Promise<LandingPlan> {
  const { root } = options;
  const config = (await loadBoard(options.session.storage)).config;
  const review = (await execute(ticketReview, options.session, options.by, { id: options.ticket }))
    .value;
  const id = review.ticket.id;
  const how = config.conductor.on_approve;
  if (how === 'none') {
    return {
      how: 'none',
      why: 'The board lands nothing on approval (conductor.on_approve).',
      expected: false,
    };
  }
  if (review.ticket.pr !== undefined) {
    // In review, the pull request the chat opened is the work: approving merges it, at the
    // commit that was handed in. Approved already, the pull request is the person's to merge.
    if (review.ticket.status === 'in_review') {
      const merge = planPullRequestMerge(options, review.ticket.pr, review.handed_in?.commit, id);
      if (merge !== undefined) return merge;
    }
    return {
      how: 'none',
      why: `It has a pull request already: ${review.ticket.pr}`,
      expected: true,
    };
  }
  const branch = review.handed_in?.branch ?? review.ticket.branch;
  if (branch === undefined) {
    return { how: 'none', why: 'It names no branch to land.', expected: false };
  }
  if (!BRANCH.test(branch)) {
    blocked(
      `${id} names ${JSON.stringify(branch)} as its branch, which is not a branch name Clara passes to git.`,
      `Set its branch with \`clara edit ${id} --branch <name>\`, then approve again.`,
      { branch },
    );
  }
  const tip = branchTip(root, branch);
  if (tip === undefined) {
    return { how: 'none', why: `Its branch ${branch} is not in this repository.`, expected: true };
  }
  // The checks and the review judged the commit handed in. A branch that has moved since
  // carries work no one has judged, so approving lands nothing until it is handed in again.
  const handedIn = review.handed_in?.commit;
  if (handedIn !== undefined && handedIn !== tip) {
    blocked(
      `${branch} is at ${tip.slice(0, 12)} now, not at ${handedIn.slice(0, 12)}, the commit ${id} was handed in on and checked.`,
      `See what changed with \`git log ${handedIn.slice(0, 12)}..${branch}\`. Send it back with \`clara request-changes ${id} "<note>"\` so the work is checked and handed in again, or put the branch back at ${handedIn.slice(0, 12)} and approve again.`,
      { branch, commit: tip, handed_in: handedIn },
    );
  }
  const commit = tip;
  const epic = landingEpic(config.conductor, review.ticket);
  if (epic !== undefined) return planEpicMerge(options, config, { id, branch, commit, epic });
  const base = config.conductor.base_branch;
  const from = baseCommit(root, base);
  if (from === undefined) {
    blocked(
      `The base branch ${base} is not in this repository, so there is nothing to land ${branch} on.`,
      'Set the base branch with `clara config conductor.base_branch <name>`, then approve again.',
      { base },
    );
  }
  const commits = commitsAhead(root, from, commit).length;
  if (commits === 0) {
    return { how: 'none', why: `${branch} has nothing that ${base} lacks.`, expected: true };
  }

  if (how === 'pr') {
    if (!hasRemote(root, REMOTE)) {
      blocked(
        `This repository has no remote named ${REMOTE} to push ${branch} to.`,
        `Add one with \`git remote add ${REMOTE} <url>\`, then approve again. ${SWITCH_MODE}`,
        { remote: REMOTE },
      );
    }
    probeGh(options, 'approve');
    return { how: 'pr', id, branch, commit, base, commits };
  }

  const here = currentBranch(root);
  if (here !== base) {
    blocked(
      `The checkout is on ${here ?? 'no branch'}, not ${base}, so Clara cannot merge ${branch} into ${base} here.`,
      `Switch to it with \`git switch ${base}\`, then approve again.`,
      { checkout: here ?? null, base },
    );
  }
  const dirty = uncommittedFiles(root) ?? [];
  if (dirty.length > 0) {
    const shown = dirty.slice(0, 5).join(', ');
    blocked(
      `The checkout has changes that are not committed: ${shown}${dirty.length > 5 ? ', …' : ''}.`,
      'Clara merges only into a clean checkout. Commit or stash them, then approve again.',
      { files: dirty },
    );
  }
  const conflicts = mergeConflicts(root, base, commit) ?? [];
  if (conflicts.length > 0) {
    const shown = conflicts.slice(0, 5).join(', ');
    blocked(
      `${branch} conflicts with ${base} in ${shown}${conflicts.length > 5 ? ', …' : ''}.`,
      `Merge ${base} into ${branch} and resolve the conflicts, then approve again; or send it back with \`clara request-changes ${id} "<note>"\`.`,
      { files: conflicts },
    );
  }
  return { how: 'merge', id, branch, commit, base, commits };
}

/** Refuses with LAND_BLOCKED when GitHub's `gh` does not start here. */
function probeGh(options: Pick<LandOptions, 'root' | 'env' | 'gh'>, again: string): void {
  const gh = options.gh ?? GH;
  const version = spawnSync(gh.command, [...gh.args, '--version'], {
    cwd: options.root,
    env: ghEnv(options.env),
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: GH_PROBE_TIMEOUT_MS,
  });
  if (version.status !== 0) {
    const code = (version.error as NodeJS.ErrnoException | undefined)?.code;
    const why =
      code === 'ENOENT'
        ? 'is not installed here'
        : version.signal !== null
          ? `did not answer within ${GH_PROBE_TIMEOUT_MS / 1000} s`
          : `does not start (it exited with ${version.status ?? code ?? 'an error'})`;
    blocked(
      `GitHub's gh command ${why}, so Clara cannot open the pull request.`,
      `Install it from https://cli.github.com and sign in with \`gh auth login\`, then ${again} again. ${SWITCH_MODE}`,
      { gh: gh.command },
    );
  }
}

/**
 * How approving merges a ticket of an epic into the epic's branch (D-179), checked before
 * anything changes: what it brings, that it merges cleanly, and that a checkout of the
 * epic's branch, if there is one, is clean.
 */
function planEpicMerge(
  options: LandOptions,
  config: Config,
  landing: Omit<Landing, 'base' | 'commits'> & { epic: string },
): LandingPlan {
  const { root } = options;
  const { id, branch, commit, epic } = landing;
  const target = epicBranch(epic);
  const base = config.conductor.base_branch;
  const from = baseCommit(root, target) ?? baseCommit(root, base);
  if (from === undefined) {
    blocked(
      `Neither ${target} nor the base branch ${base} is in this repository, so there is nothing to land ${branch} on.`,
      'Set the base branch with `clara config conductor.base_branch <name>`, then approve again.',
      { base, epic: target },
    );
  }
  const commits = commitsAhead(root, from, commit).length;
  if (commits === 0) {
    return { how: 'none', why: `${branch} has nothing that ${target} lacks.`, expected: true };
  }
  const conflicts = mergeConflicts(root, from, commit) ?? [];
  if (conflicts.length > 0) {
    const shown = conflicts.slice(0, 5).join(', ');
    blocked(
      `${branch} conflicts with ${target} in ${shown}${conflicts.length > 5 ? ', …' : ''}.`,
      `Merge ${target} into ${branch} and resolve the conflicts, then approve again; or send it back with \`clara request-changes ${id} "<note>"\`.`,
      { files: conflicts, epic: target },
    );
  }
  const checkout = listWorktrees(root).find((worktree) => worktree.branch === target)?.path;
  if (checkout !== undefined) {
    const dirty = uncommittedFiles(checkout) ?? [];
    if (dirty.length > 0) {
      const shown = dirty.slice(0, 5).join(', ');
      blocked(
        `${target} is checked out in ${checkout}, which has changes that are not committed: ${shown}${dirty.length > 5 ? ', …' : ''}.`,
        'Clara merges only into a clean checkout. Commit or stash them, or switch that checkout to another branch, then approve again.',
        { files: dirty, epic: target },
      );
    }
  }
  const push = config.conductor.on_approve === 'pr' && hasRemote(root, REMOTE);
  return {
    how: 'epic',
    id,
    branch,
    commit,
    base: target,
    commits,
    epic,
    from,
    ...(checkout !== undefined && { checkout }),
    push,
  };
}

/**
 * How approving merges the ticket's open pull request, or undefined when gh cannot say what it
 * is. A merged or closed one lands nothing; a branch that moved after the hand-in is refused.
 */
function planPullRequestMerge(
  options: LandOptions,
  ref: string,
  handedIn: string | undefined,
  id: string,
): LandingPlan | undefined {
  const pr = readPullRequest(ref, { root: options.root, env: options.env, gh: options.gh ?? GH });
  if (pr === undefined) return undefined;
  if (pr.state === 'merged') {
    return { how: 'none', why: `Its pull request is merged already: ${pr.url}`, expected: true };
  }
  if (pr.state === 'closed') {
    return {
      how: 'none',
      why: `Its pull request is closed without merging: ${pr.url}`,
      expected: true,
    };
  }
  if (handedIn !== undefined && pr.head !== undefined && handedIn !== pr.head) {
    blocked(
      `${pr.url} is at ${pr.head.slice(0, 12)} now, not at ${handedIn.slice(0, 12)}, the commit ${id} was handed in on and checked.`,
      `Send it back with \`clara request-changes ${id} "<note>"\` so the work is checked and handed in again, or merge it yourself on GitHub.`,
      { pr: pr.url, commit: pr.head, handed_in: handedIn },
    );
  }
  const head = handedIn ?? pr.head;
  if (head === undefined) {
    blocked(
      `gh did not say which commit ${pr.url} is at, so Clara cannot merge only what was checked.`,
      'Merge it yourself on GitHub; the board approves the ticket when it sees the merge.',
      { pr: pr.url },
    );
  }
  return { how: 'pr-merge', id, pr, head };
}

/**
 * Lands the work as planned. Call it once the approval is recorded. Fails with LAND_FAILED,
 * whose hint says that approving again lands it.
 */
export async function land(options: LandOptions, plan: LandingPlan): Promise<Landed> {
  if (plan.how === 'none') return plan;
  if (plan.how === 'pr-merge') return mergeOpenPullRequest(options, plan);
  const again = `${plan.id} is approved. Fix what is said above, then run \`clara approve ${plan.id}\` again to land it.`;
  try {
    if (plan.how === 'epic') return await mergeIntoEpic(options, plan);
    return plan.how === 'pr'
      ? await openPullRequest(options, plan, again)
      : await mergeLocally(options, plan);
  } catch (error) {
    if (isClaraError(error) && error.code === 'GIT_ERROR') {
      throw fail('LAND_FAILED', error.message, again, { branch: plan.branch });
    }
    throw error;
  }
}

async function mergeOpenPullRequest(options: LandOptions, plan: PullRequestMerge): Promise<Landed> {
  mergePullRequest(plan.pr, plan.head, {
    root: options.root,
    env: options.env,
    gh: options.gh ?? GH,
    // Approved already, the ticket lands nothing on a second approval: the merge is the person's.
    again: `${plan.id} is approved. Fix what is said above, then merge ${plan.pr.url} on GitHub.`,
  });
  await execute(ticketComment, options.session, options.by, {
    id: plan.id,
    text: `Merged ${plan.pr.url} on GitHub at ${plan.head.slice(0, 12)}.`,
  });
  return { how: 'pr-merge', url: plan.pr.url, number: plan.pr.number };
}

async function openPullRequest(
  options: LandOptions,
  plan: Extract<LandingPlan, { how: 'pr' }>,
  again: string,
): Promise<Landed> {
  const { url, existed } = await openTicketPullRequest({ ...options, ...plan, again });
  // The pull request has the branch now; the ticket's worktree is done with.
  const tidy = tidyUp(options, plan.id, plan.branch, false);
  return {
    how: 'pr',
    branch: plan.branch,
    url,
    existed,
    ...(tidy.left !== undefined && { left: tidy.left }),
  };
}

export interface PullRequestRequest
  extends Pick<LandOptions, 'root' | 'session' | 'env' | 'by' | 'gh'> {
  id: string;
  branch: string;
  /** The commit pushed as the branch. */
  commit: string;
  base: string;
  /** What a failure's hint says to do. */
  again: string;
  /** Added to git's environment for the push alone, as the GitHub Action's credentials are. */
  pushEnv?: Record<string, string>;
  /**
   * Says `(closes APP-12)` in the title, so merging the pull request marks the ticket done by
   * the merge rules (D12). The Action's work mode asks for it; a person's approval does not,
   * having marked the ticket done already.
   */
  closes?: boolean;
  /** The pull request's title and body, when they are not made from the ticket: an epic's. */
  title?: string;
  body?: string;
}

/**
 * Pushes the ticket's branch and opens its pull request with `gh`, or finds the one open for
 * the branch already, and records it on the ticket. Fails with LAND_FAILED.
 */
export async function openTicketPullRequest(
  request: PullRequestRequest,
): Promise<{ url: string; existed: boolean }> {
  const { root, again } = request;
  pushBranch(root, REMOTE, request.branch, request.commit, request.pushEnv);
  const review =
    request.title !== undefined && request.body !== undefined
      ? undefined
      : (await execute(ticketReview, request.session, request.by, { id: request.id })).value;
  const gh = request.gh ?? GH;
  const closes = request.closes === true ? ` (closes ${request.id})` : '';
  const ran = spawnSync(
    gh.command,
    [
      ...gh.args,
      'pr',
      'create',
      '--base',
      request.base,
      '--head',
      request.branch,
      '--title',
      // The title becomes the squash commit's subject, which sync reads for closing words.
      request.title ??
        `${review?.ticket.id ?? request.id}: ${defuse(review?.ticket.title ?? '')}${closes}`,
      '--body-file',
      '-',
    ],
    {
      cwd: root,
      env: ghEnv(request.env),
      input: request.body ?? (review === undefined ? '' : pullRequestBody(review, request.by)),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: GH_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
    },
  );
  const out = ran.stdout ?? '';
  const err = ran.stderr ?? '';
  let url = pullRequestUrl(out);
  let existed = false;
  if (ran.status !== 0 || url === undefined) {
    // gh refuses a second pull request for the same branch, and names the first.
    const first = /already exists/i.test(err) ? pullRequestUrl(err) : undefined;
    if (first === undefined) {
      const said =
        redact(err, request.env).trim().split('\n').slice(0, 4).join(' ') ||
        ran.error?.message ||
        'gh gave no reason';
      throw fail(
        'LAND_FAILED',
        `gh could not open the pull request for ${request.branch}: ${said}`,
        again,
        {
          branch: request.branch,
        },
      );
    }
    url = first;
    existed = true;
  }
  await execute(ticketUpdate, request.session, request.by, { id: request.id, pr: url });
  return { url, existed };
}

async function mergeLocally(
  options: LandOptions,
  plan: Extract<LandingPlan, { how: 'merge' }>,
): Promise<Landed> {
  const review = (await execute(ticketReview, options.session, options.by, { id: plan.id })).value;
  const commit = mergeBranch(
    options.root,
    plan.branch,
    `Merge ${review.ticket.id}: ${defuse(review.ticket.title)}`,
    plan.commit,
  );
  await execute(ticketComment, options.session, options.by, {
    id: plan.id,
    text: `Merged ${plan.branch} into ${plan.base} as ${commit.slice(0, 12)}.`,
  });
  // A branch Clara made for the ticket goes with its worktree; a person's own branch stays.
  const tidy = tidyUp(options, plan.id, plan.branch, isRunBranch(plan.branch, plan.id));
  return {
    how: 'merge',
    branch: plan.branch,
    base: plan.base,
    commit,
    deleted: tidy.deleted,
    ...(tidy.left !== undefined && { left: tidy.left }),
  };
}

/**
 * Merges a ticket of an epic into the epic's branch (D-179), making the branch from the base
 * branch the first time, and pushes it under `on_approve: pr`. When that was the epic's last
 * ticket, the epic lands too; what fails of that is reported, as the ticket is landed.
 */
async function mergeIntoEpic(options: LandOptions, plan: EpicMerge): Promise<Landed> {
  const { root } = options;
  const target = plan.base;
  createBranch(root, target, plan.from);
  const review = (await execute(ticketReview, options.session, options.by, { id: plan.id })).value;
  const message = `Merge ${review.ticket.id}: ${defuse(review.ticket.title)}`;
  const commit =
    plan.checkout === undefined
      ? mergeIntoBranch(root, target, plan.commit, message)
      : mergeBranch(plan.checkout, plan.branch, message, plan.commit);
  await execute(ticketComment, options.session, options.by, {
    id: plan.id,
    text: `Merged ${plan.branch} into ${target} as ${commit.slice(0, 12)}. It lands with ${plan.epic}.`,
  });
  const tidy = tidyUp(options, plan.id, plan.branch, isRunBranch(plan.branch, plan.id));
  const left: string[] = tidy.left === undefined ? [] : [tidy.left];
  let pushed = false;
  if (plan.push) {
    try {
      pushBranch(root, REMOTE, target);
      pushed = true;
    } catch (error) {
      if (!(isClaraError(error) && error.code === 'GIT_ERROR')) throw error;
      left.push(error.message);
    }
  }
  let landed: Landed | undefined;
  try {
    if (await epicFinished(options, plan.epic)) {
      landed = await landEpic({ ...options, ticket: plan.epic });
    }
  } catch (error) {
    if (!isClaraError(error)) throw error;
    left.push(`${error.message} ${error.hint ?? `Land it with \`clara land ${plan.epic}\`.`}`);
  }
  return {
    how: 'epic',
    branch: plan.branch,
    epic: plan.epic,
    target,
    commit,
    deleted: tidy.deleted,
    pushed,
    ...(landed !== undefined && { landed }),
    ...(left.length > 0 && { left: left.join(' ') }),
  };
}

/** Whether every ticket of the epic is done, so the epic is ready to land. */
async function epicFinished(options: LandOptions, epic: string): Promise<boolean> {
  const board = await loadBoard(options.session.storage);
  const children = epicChildren(epic, board.tickets.values());
  return children.length > 0 && children.every((child) => child.status === 'done');
}

/**
 * Lands an epic's branch, `clara/epic/<id>`, on the base branch (D-179): under
 * `on_approve: pr` it pushes the branch and opens one pull request that lists the epic's
 * tickets, and under `merge` it merges the branch in the main checkout. Approving an epic's
 * last ticket calls it; `clara land <epic>` calls it too. Fails with LAND_BLOCKED before
 * anything changes, and with LAND_FAILED after.
 */
export async function landEpic(options: LandOptions): Promise<Landed> {
  const { root } = options;
  const board = await loadBoard(options.session.storage);
  const { config } = board;
  const id = options.ticket;
  const epic = board.tickets.get(id) ?? board.archived.get(id);
  if (epic === undefined) {
    throw fail(
      'NOT_FOUND',
      `There is no ticket ${id}.`,
      'See the epics with `clara list type:epic`.',
      {
        ticket: id,
      },
    );
  }
  if (epic.type !== 'epic') {
    blocked(
      `${id} is not an epic, so it has no branch of its own to land.`,
      `Approve it with \`clara approve ${id}\`, which lands its work.`,
      { ticket: id },
    );
  }
  if (config.conductor.land_per !== 'epic') {
    blocked(
      `The board lands work ticket by ticket, so ${id} has no branch of its own to land.`,
      'Gather an epic’s tickets on its branch with `clara config conductor.land_per epic`.',
      { ticket: id },
    );
  }
  const how = config.conductor.on_approve;
  if (how === 'none') {
    return {
      how: 'none',
      why: 'The board lands nothing on approval (conductor.on_approve).',
      expected: false,
    };
  }
  if (epic.pr !== undefined) {
    return { how: 'none', why: `It has a pull request already: ${epic.pr}`, expected: true };
  }
  const branch = epicBranch(id);
  const tip = branchTip(root, branch);
  if (tip === undefined) {
    return { how: 'none', why: `No ticket of it has landed on ${branch} yet.`, expected: true };
  }
  const base = config.conductor.base_branch;
  const from = baseCommit(root, base);
  if (from === undefined) {
    blocked(
      `The base branch ${base} is not in this repository, so there is nothing to land ${branch} on.`,
      'Set the base branch with `clara config conductor.base_branch <name>`, then try again.',
      { base },
    );
  }
  if (commitsAhead(root, from, tip).length === 0) {
    return { how: 'none', why: `${branch} has nothing that ${base} lacks.`, expected: true };
  }
  const children = epicChildren(id, board.tickets.values()).filter(
    (child) => child.status === 'done',
  );
  const again = `Fix what is said above, then run \`clara land ${id}\`.`;

  if (how === 'pr') {
    if (!hasRemote(root, REMOTE)) {
      blocked(
        `This repository has no remote named ${REMOTE} to push ${branch} to.`,
        `Add one with \`git remote add ${REMOTE} <url>\`, then run \`clara land ${id}\`.`,
        { remote: REMOTE },
      );
    }
    probeGh(options, `run \`clara land ${id}\``);
    const summaries = await Promise.all(
      children.map(
        async (child) =>
          (await execute(ticketReview, options.session, options.by, { id: child.id })).value
            .handed_in?.summary,
      ),
    );
    try {
      const { url, existed } = await openTicketPullRequest({
        ...options,
        id,
        branch,
        commit: tip,
        base,
        again,
        title: `${id}: ${defuse(epic.title)}`,
        body: epicPullRequestBody(epic, branch, children, summaries, options.by),
      });
      return { how: 'pr', branch, url, existed };
    } catch (error) {
      if (isClaraError(error) && error.code === 'GIT_ERROR') {
        throw fail('LAND_FAILED', error.message, again, { branch });
      }
      throw error;
    }
  }

  const here = currentBranch(root);
  if (here !== base) {
    blocked(
      `The checkout is on ${here ?? 'no branch'}, not ${base}, so Clara cannot merge ${branch} into ${base} here.`,
      `Switch to it with \`git switch ${base}\`, then run \`clara land ${id}\`.`,
      { checkout: here ?? null, base },
    );
  }
  const dirty = uncommittedFiles(root) ?? [];
  if (dirty.length > 0) {
    blocked(
      `The checkout has changes that are not committed: ${dirty.slice(0, 5).join(', ')}${dirty.length > 5 ? ', …' : ''}.`,
      `Clara merges only into a clean checkout. Commit or stash them, then run \`clara land ${id}\`.`,
      { files: dirty },
    );
  }
  const conflicts = mergeConflicts(root, base, tip) ?? [];
  if (conflicts.length > 0) {
    blocked(
      `${branch} conflicts with ${base} in ${conflicts.slice(0, 5).join(', ')}${conflicts.length > 5 ? ', …' : ''}.`,
      `Merge ${base} into ${branch} and resolve the conflicts, then run \`clara land ${id}\`.`,
      { files: conflicts },
    );
  }
  let commit: string;
  try {
    commit = mergeBranch(root, branch, `Merge ${id}: ${defuse(epic.title)}`, tip);
  } catch (error) {
    if (isClaraError(error) && error.code === 'GIT_ERROR') {
      throw fail('LAND_FAILED', error.message, again, { branch });
    }
    throw error;
  }
  await execute(ticketComment, options.session, options.by, {
    id,
    text: `Merged ${branch} into ${base} as ${commit.slice(0, 12)}.`,
  });
  // The epic's branch is Clara's, and all of it is on the base branch now.
  let deleted = false;
  let left: string | undefined;
  try {
    deleteBranch(root, branch);
    deleted = true;
  } catch (error) {
    if (!(isClaraError(error) && error.code === 'GIT_ERROR')) throw error;
    left = error.message;
  }
  return { how: 'merge', branch, base, commit, deleted, ...(left !== undefined && { left }) };
}

/**
 * Closes the ticket's worktree once its work has landed. The work is landed whatever happens
 * here, so a failure is reported, not raised: approving again would find nothing to land.
 */
function tidyUp(
  options: LandOptions,
  id: string,
  branch: string,
  deleteBranch: boolean,
): { deleted: boolean; left?: string } {
  try {
    return { deleted: closeTicketWorktree(options, id, branch, deleteBranch) };
  } catch (error) {
    if (!(isClaraError(error) && error.code === 'GIT_ERROR')) throw error;
    return { deleted: false, left: error.message };
  }
}

/**
 * Removes the ticket's worktree under CLARA_HOME, and its branch when asked. Returns whether
 * the branch was deleted. A worktree a person made elsewhere is never touched.
 */
export function closeTicketWorktree(
  options: Pick<LandOptions, 'root' | 'home'>,
  id: string,
  branch: string,
  deleteBranch: boolean,
): boolean {
  const path = worktreeFolder(options.home, options.root, id);
  const ours = worktreeAt(options.root, path);
  if (ours === undefined && !deleteBranch) return false;
  closeWorktree({
    root: options.root,
    path,
    branch,
    deleteBranch: deleteBranch && (ours === undefined || ours.branch === branch),
  });
  return deleteBranch && !branchExists(options.root, branch);
}

/** gh asks nothing and prints no colour or update notice when Clara runs it. */
function ghEnv(env: Record<string, string | undefined>): Record<string, string | undefined> {
  return { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' };
}

/** The last pull request address in gh's words. */
function pullRequestUrl(text: string): string | undefined {
  const found = [...text.matchAll(/https:\/\/[^\s<>"'`\\]+\/pull\/\d+/g)];
  return found.at(-1)?.[0];
}

// -----------------------------------------------------------------------------------------
// The pull request's body
// -----------------------------------------------------------------------------------------

const ZERO_WIDTH_SPACE = '​';

/**
 * Ticket text written by agents and strangers, made unable to act on GitHub or on the board:
 * an `@name` would notify that person, `fixes #12` would close issue 12 when the pull request
 * merges, and `fixes APP-3` in a title or a description that becomes a merge's message would
 * close ticket APP-3 when sync reads it (D-129). A zero-width space after the `@` and after
 * the keyword keeps the words readable.
 */
export function defuse(text: string): string {
  return (
    text
      // Not an email address: GitHub mentions only an `@` that follows no word.
      .replace(/(?<![\w.+-])@(?=[A-Za-z0-9])/g, `@${ZERO_WIDTH_SPACE}`)
      .replace(
        // As GitHub reads an issue on the same line, and as sync reads a ticket id: after
        // anything but a letter or digit, across any space (CLOSING_WORD in rules/sync.ts).
        /(?<![A-Za-z0-9])(close[sd]?|fix(?:e[sd])?|resolve[sd]?)(?=:?[ \t]+(?:(?:[\w.-]+\/[\w.-]+)?#\d|https?:\/\/)|:?\s+[A-Z][A-Z0-9]{1,7}-[1-9])/gi,
        `$1${ZERO_WIDTH_SPACE}`,
      )
  );
}

function seconds(ms: number): string {
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}

/**
 * The pull request's body, from the ticket: what was done, the criteria, the checks on the
 * commit handed in, and the description, folded away. Every piece of ticket text in it is
 * defused.
 */
export function pullRequestBody(review: TicketReview, by: string): string {
  const { ticket, handed_in: handedIn, checks } = review;
  const lines: string[] = [];
  const summary = handedIn?.summary.trim() ?? '';
  if (summary !== '') lines.push(defuse(summary), '');
  lines.push(`**Ticket:** ${ticket.id} · ${defuse(ticket.title)}`);
  if (review.criteria.length > 0) {
    lines.push('', '### Acceptance criteria', '');
    for (const criterion of review.criteria) {
      lines.push(`- [${criterion.done ? 'x' : ' '}] ${defuse(criterion.text)}`);
    }
  }
  if (checks !== undefined) {
    const short = checks.commit.slice(0, 12);
    const failed = checks.results.filter((result) => !result.passed).length;
    lines.push(
      '',
      '### Checks',
      '',
      checks.passed
        ? `All ${checks.results.length} passed on \`${short}\`:`
        : `${failed} of ${checks.results.length} failed on \`${short}\`${checks.missing.length > 0 ? `, and ${checks.missing.join(', ')} did not run` : ''}:`,
      '',
    );
    for (const result of checks.results) {
      lines.push(
        `- ${result.passed ? '✓' : '✗'} ${defuse(result.name)} (${seconds(result.duration_ms)})`,
      );
    }
  }
  const description = review.description.trim();
  if (description !== '') {
    const cut =
      description.length > DESCRIPTION_CAP
        ? `${description.slice(0, DESCRIPTION_CAP)}\n\n[…]`
        : description;
    lines.push('', '<details><summary>Description</summary>', '', defuse(cut), '', '</details>');
  }
  const approved = `approved by ${defuse(by)}, and opened by Clara.`;
  lines.push(
    '',
    '---',
    handedIn === undefined
      ? `A${approved.slice(1)}`
      : `Handed in by ${defuse(handedIn.actor)}; ${approved}`,
  );
  return `${lines.join('\n')}\n`;
}

/** The most of a ticket's hand-in an epic's pull request carries. */
const SUMMARY_CAP = 600;

/**
 * An epic's pull request body (D-179): its tickets, each with what it handed in, and a closing
 * line for each, so merging the pull request closes them by the merge rules. Ticket text is
 * defused; the closing lines are Clara's own.
 */
export function epicPullRequestBody(
  epic: Pick<Ticket, 'id' | 'title'>,
  branch: string,
  children: readonly Pick<Ticket, 'id' | 'title'>[],
  summaries: readonly (string | undefined)[],
  by: string,
): string {
  const lines: string[] = [`**Epic:** ${epic.id} · ${defuse(epic.title)}`, ''];
  lines.push(
    children.length === 1
      ? `Its one ticket was approved and merged into \`${branch}\`:`
      : `Its ${children.length} tickets were each approved and merged into \`${branch}\`:`,
    '',
  );
  children.forEach((child, i) => {
    lines.push(`- **${child.id}** · ${defuse(child.title)}`);
    const summary = summaries[i]?.trim() ?? '';
    if (summary !== '') {
      const cut = summary.length > SUMMARY_CAP ? `${summary.slice(0, SUMMARY_CAP)}…` : summary;
      lines.push(`  ${defuse(cut).replace(/\n+/g, ' ')}`);
    }
  });
  lines.push('');
  for (const child of children) lines.push(`Closes ${child.id}`);
  lines.push(`Closes ${epic.id}`);
  lines.push('', '---', `Landed per epic; approved by ${defuse(by)}, and opened by Clara.`);
  return `${lines.join('\n')}\n`;
}
