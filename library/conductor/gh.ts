/**
 * Asking `gh` about a pull request and merging one (D-162). Only references `ghReference`
 * passes and full commit ids reach it, as arguments with no shell; `gh` uses the person's own
 * sign-in, and Clara holds no token.
 */
import { spawnSync } from 'node:child_process';
import { fail } from '../errors.js';
import { ghReference, type PullRequestState, parsePullRequest, SHA } from '../github/pr.js';

/** A program and the arguments before Clara's own, so tests can stand in for `gh`. */
export interface GhProgram {
  command: string;
  args: readonly string[];
}

/** How long `gh` may take to answer about one pull request. */
const VIEW_TIMEOUT_MS = 30_000;
/** How long `gh` may take to merge one. */
const MERGE_TIMEOUT_MS = 120_000;

/** gh never stops to ask, nor to say an update is out. */
function ghEnv(env: Record<string, string | undefined>): Record<string, string | undefined> {
  return { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' };
}

export interface GhOptions {
  /** The checkout gh runs in, so a number names a pull request of its repository. */
  root: string;
  env: Record<string, string | undefined>;
  gh: GhProgram;
}

/**
 * What GitHub says of the pull request `pr` names: undefined when it is not a reference Clara
 * passes to gh, or gh could not say (not installed, signed out, no such pull request).
 */
export function readPullRequest(pr: string, options: GhOptions): PullRequestState | undefined {
  const ref = ghReference(pr);
  if (ref === undefined) return undefined;
  const { gh } = options;
  const ran = spawnSync(
    gh.command,
    [
      ...gh.args,
      'pr',
      'view',
      ref,
      '--json',
      'number,url,state,headRefOid,mergedAt,mergedBy,statusCheckRollup',
    ],
    {
      cwd: options.root,
      env: ghEnv(options.env),
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: VIEW_TIMEOUT_MS,
    },
  );
  if (ran.status !== 0 || typeof ran.stdout !== 'string') return undefined;
  return parsePullRequest(ran.stdout);
}

/**
 * Squash-merges the pull request, only while its branch is still at `head`, the commit that
 * was checked and approved, so nothing pushed after the review is merged with it. Fails with
 * LAND_FAILED and gh's words.
 */
export function mergePullRequest(
  pr: PullRequestState,
  head: string,
  options: GhOptions & { again: string },
): void {
  if (!SHA.test(head)) {
    throw fail('LAND_FAILED', `${head} is not a commit Clara passes to gh.`, options.again);
  }
  const { gh } = options;
  const ran = spawnSync(
    gh.command,
    [...gh.args, 'pr', 'merge', pr.url, '--squash', '--match-head-commit', head],
    {
      cwd: options.root,
      env: ghEnv(options.env),
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: MERGE_TIMEOUT_MS,
    },
  );
  if (ran.status !== 0) {
    const said = `${ran.stderr ?? ''}`.trim().split('\n').slice(-3).join(' ').slice(0, 400);
    const why =
      (ran.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
        ? "GitHub's gh command is not installed here"
        : ran.signal !== null
          ? `gh did not answer within ${MERGE_TIMEOUT_MS / 1000} s`
          : `gh could not merge it${said === '' ? '' : `: ${said}`}`;
    throw fail('LAND_FAILED', `Clara did not merge ${pr.url}: ${why}.`, options.again, {
      pr: pr.url,
    });
  }
}
