/**
 * Where a run works: a git worktree of its own under `CLARA_HOME`, on a branch of its own
 * named for its ticket, `clara/<id>-<slug>` (D8). The person's checkout is never touched, and
 * agents working in parallel never share files.
 *
 * A ticket keeps its worktree and its branch from one run to the next: answering a question,
 * asking for changes or running it again carries on where the last run stopped. The board's
 * setup commands, such as `npm ci`, run once when the worktree is made, and only after a
 * person on this machine trusted them (see `trust.ts`).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { basename, join } from 'node:path';
import { fail } from '../errors.js';
import {
  addWorktree,
  baseCommit,
  branchExists,
  createBranch,
  deleteBranch,
  listWorktrees,
  pruneWorktrees,
  removeWorktree,
  samePath,
  worktreeChanged,
} from '../git/worktree.js';
import { slugify } from '../model/ids.js';
import { epicBranch, landingEpic } from '../model/landing.js';
import type { AgentProfile, Ticket } from '../model/types.js';
import { type CheckRun, runChecks } from './gates.js';
import { commandsToTrust, type TrustConfig, trustStore } from './trust.js';

/** The branch a ticket's runs work on: `clara/PAY-7-refund-webhooks`. */
export function runBranch(ticket: Pick<Ticket, 'id' | 'title'>): string {
  const slug = slugify(ticket.title);
  return slug === '' ? `clara/${ticket.id}` : `clara/${ticket.id}-${slug}`;
}

/** Whether `branch` is one Clara made for this ticket, whatever its title was then. */
export function isRunBranch(branch: string, id: string): boolean {
  return branch === `clara/${id}` || branch.startsWith(`clara/${id}-`);
}

/**
 * The folder of a repository's worktrees: its name, to be read, and a digest of its real
 * path, so two clones with the same name never share one.
 */
export function worktreesOf(home: string, root: string): string {
  let real = root;
  try {
    real = fs.realpathSync.native(root);
  } catch {
    // A path that cannot be resolved is still a name for the repository.
  }
  const digest = createHash('sha256').update(real).digest('hex').slice(0, 10);
  const name = slugify(basename(real), 30) || 'repo';
  return join(home, 'worktrees', `${name}-${digest}`);
}

/** The worktree of one ticket. */
export function worktreeFolder(home: string, root: string, id: string): string {
  return join(worktreesOf(home, root), id);
}

export interface OpenWorktreeOptions {
  /** The main checkout. */
  root: string;
  /** `CLARA_HOME`. */
  home: string;
  ticket: Pick<Ticket, 'id' | 'title' | 'branch' | 'epic'>;
  config: TrustConfig;
  /** The board's agent profiles, whose custom commands are trusted together with the setup. */
  agents: Iterable<Pick<AgentProfile, 'name' | 'adapter' | 'command'>>;
  /** The environment setup commands run with. */
  env: Record<string, string | undefined>;
  /** Called as each setup command ends, to show progress. */
  onSetup?: (result: CheckRun) => void;
  /** Aborting stops the setup command that runs; the worktree is then removed, as on a failure. */
  signal?: AbortSignal;
}

export interface OpenedWorktree {
  path: string;
  branch: string;
  /** True when this call made the worktree, and so ran the setup commands. */
  created: boolean;
  /** What each setup command did, up to the first that failed. */
  setup: CheckRun[];
  /**
   * False when a setup command failed. The worktree is then removed again, and the branch
   * too when this call made it, so the next run starts clean and runs setup again.
   */
  ready: boolean;
}

/** The branch the ticket already has, if Clara made it and it is still there. */
function existingBranch(root: string, ticket: OpenWorktreeOptions['ticket']): string | undefined {
  if (ticket.branch !== undefined && isRunBranch(ticket.branch, ticket.id)) {
    if (branchExists(root, ticket.branch)) return ticket.branch;
  }
  const named = runBranch(ticket);
  return branchExists(root, named) ? named : undefined;
}

/**
 * The commit a new branch for the ticket starts at: the tip of its epic's branch when the
 * board lands per epic, made from the base branch the first time (D-179), else the base branch.
 */
export function startingPoint(
  root: string,
  config: Pick<TrustConfig, 'conductor'>,
  ticket: Pick<Ticket, 'id' | 'epic'>,
): string {
  const base = config.conductor.base_branch;
  const from = baseCommit(root, base);
  const epic = landingEpic(config.conductor, ticket);
  if (epic !== undefined) {
    const branch = epicBranch(epic);
    const tip = baseCommit(root, branch);
    if (tip !== undefined) {
      if (!branchExists(root, branch)) createBranch(root, branch, tip);
      return tip;
    }
  }
  if (from === undefined) {
    throw fail(
      'NOT_FOUND',
      `There is no branch ${base} to start ${ticket.id}'s branch from.`,
      'Set `conductor.base_branch` in the board’s config to a branch this repository has.',
    );
  }
  if (epic !== undefined) createBranch(root, epicBranch(epic), from);
  return from;
}

/**
 * The ticket's worktree, made when it is missing: on the ticket's branch when it has one,
 * otherwise on a new one from the board's base branch. Refuses with NOT_TRUSTED, before
 * anything is made, when there are setup commands no person on this machine has trusted.
 */
export async function openWorktree(options: OpenWorktreeOptions): Promise<OpenedWorktree> {
  const { root, home, ticket, config } = options;
  const path = worktreeFolder(home, root, ticket.id);

  // A folder deleted by hand leaves git listing a worktree that is not there; forget those.
  if (!fs.existsSync(path)) pruneWorktrees(root);
  const known = listWorktrees(root).find((tree) => samePath(tree.path, path));
  if (known !== undefined) {
    if (!fs.existsSync(path)) {
      throw fail(
        'GIT_ERROR',
        `Git still lists a worktree for ${ticket.id} at ${path}, but its folder is gone.`,
        `It is locked: unlock it with \`git worktree unlock ${path}\`, then run \`git worktree prune\`.`,
      );
    }
    if (known.branch === undefined || !isRunBranch(known.branch, ticket.id)) {
      throw fail(
        'GIT_ERROR',
        `The worktree for ${ticket.id} at ${path} is not on one of its branches.`,
        `Switch it back to its clara/${ticket.id}-… branch, or remove it with \`git worktree remove ${path}\`.`,
      );
    }
    const moved = worktreeChanged(root, path);
    if (moved !== undefined) {
      throw fail(
        'GIT_ERROR',
        `The git files of ${ticket.id}'s worktree at ${path} are not as git made them, so Clara runs nothing there. ${moved}`,
        `Look at it by hand, then remove it with \`git worktree remove --force ${path}\` and start again.`,
      );
    }
    return { path, branch: known.branch, created: false, setup: [], ready: true };
  }
  if (fs.existsSync(path)) {
    throw fail(
      'ALREADY_EXISTS',
      `A folder that is not a worktree of this repository is in the way at ${path}.`,
      'Move it or delete it, then start the run again.',
    );
  }

  const setup = config.conductor.setup;
  if (
    setup.length > 0 &&
    !trustStore(home).isTrusted(root, commandsToTrust(config, options.agents))
  ) {
    throw fail(
      'NOT_TRUSTED',
      'The setup commands in this board have not been trusted on this machine.',
      'Read them with `clara trust`, then trust them with `clara trust --yes`.',
    );
  }

  const branch = existingBranch(root, ticket);
  let made = false;
  if (branch !== undefined) {
    addWorktree(root, path, branch);
  } else {
    addWorktree(root, path, runBranch(ticket), startingPoint(root, config, ticket));
    made = true;
  }
  const on = branch ?? runBranch(ticket);

  const results: CheckRun[] = [];
  const timeout_s = Math.min(86_400, Math.max(60, Math.round(config.conductor.max_minutes * 60)));
  for (const [index, run] of setup.entries()) {
    const [result] = await runChecks([{ name: `setup-${index + 1}`, run, timeout_s }], {
      cwd: path,
      env: options.env,
      ...(options.signal !== undefined && { signal: options.signal }),
    });
    if (result === undefined) {
      // Stopped before it began: the same as a stopped command.
      removeWorktree(root, path);
      if (made) deleteBranch(root, on);
      return { path, branch: on, created: true, setup: results, ready: false };
    }
    options.onSetup?.(result);
    results.push(result);
    if (!result.passed) {
      removeWorktree(root, path);
      if (made) deleteBranch(root, on);
      return { path, branch: on, created: true, setup: results, ready: false };
    }
  }
  return { path, branch: on, created: true, setup: results, ready: true };
}

export interface CloseWorktreeOptions {
  root: string;
  path: string;
  branch: string;
  /** Delete the branch too: when its work was rejected, or merged into the base. */
  deleteBranch: boolean;
}

/** Removes a ticket's worktree, and its branch when asked. What is gone is already gone. */
export function closeWorktree(options: CloseWorktreeOptions): void {
  removeWorktree(options.root, options.path);
  if (options.deleteBranch) deleteBranch(options.root, options.branch);
}
