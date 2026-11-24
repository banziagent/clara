/**
 * A ticket's pull request, as GitHub's own `gh` reports it (D-162). Clara asks with fixed
 * arguments and a reference it has checked: a number, or an address on github.com that names a
 * pull request. It holds no token: `gh` uses the person's own sign-in.
 *
 * What `gh` last said about each ticket's pull request is kept on this machine, in
 * `.clara/.local/prs.json`, so the board can show its state without asking GitHub on every read.
 */
import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import { fail } from '../errors.js';
import type { LocalStore } from '../storage/types.js';

/** A program and the arguments before Clara's own, so tests can stand in for `gh`. */
export interface GhProgram {
  command: string;
  args: readonly string[];
}

/** An address of a pull request on github.com. A repository is never named `.` or `..`. */
export const GITHUB_PR =
  /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/(?!\.{1,2}\/)[A-Za-z0-9._-]{1,100}\/pull\/[1-9][0-9]{0,8}$/;
const PR_NUMBER = /^[1-9][0-9]{0,8}$/;
const SHA = /^[0-9a-f]{40}$/;
/** A GitHub login, as gh gives it; an app shows as `name[bot]`. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;

/** How long `gh` may take to answer about one pull request. */
const VIEW_TIMEOUT_MS = 30_000;
/** How long `gh` may take to merge one. */
const MERGE_TIMEOUT_MS = 120_000;

export const PR_STATES = ['open', 'merged', 'closed'] as const;
export const PR_CHECKS = ['passing', 'failing', 'pending', 'none'] as const;

export const pullRequestStateSchema = z.object({
  number: z.number().int().min(1),
  /** Always an address on github.com: anything else gh said is left out. */
  url: z.string().regex(GITHUB_PR),
  state: z.enum(PR_STATES),
  /** The commit the pull request's branch is at. */
  head: z.string().regex(SHA).optional(),
  checks: z.enum(PR_CHECKS),
  merged_by: z.string().regex(LOGIN).optional(),
  merged_at: z.string().optional(),
});
export type PullRequestState = z.infer<typeof pullRequestStateSchema>;

/** A pull request as the board shows it: which ticket, and when gh was asked. */
export const knownPullRequestSchema = pullRequestStateSchema.extend({
  ticket: z.string(),
  /** The reference on the ticket that this answers for. */
  ref: z.string(),
  read: z.string(),
});
export type KnownPullRequest = z.infer<typeof knownPullRequestSchema>;

/** The reference Clara passes to gh for a ticket's `pr`, or undefined when it names none. */
export function ghReference(pr: string): string | undefined {
  return PR_NUMBER.test(pr) || GITHUB_PR.test(pr) ? pr : undefined;
}

function ghEnv(env: Record<string, string | undefined>): Record<string, string | undefined> {
  return { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' };
}

const rollupItem = z.looseObject({
  __typename: z.string().optional(),
  status: z.string().nullish(),
  conclusion: z.string().nullish(),
  state: z.string().nullish(),
});

const viewed = z.looseObject({
  number: z.number().int().min(1),
  url: z.string(),
  state: z.string(),
  headRefOid: z.string().nullish(),
  mergedAt: z.string().nullish(),
  mergedBy: z.looseObject({ login: z.string() }).nullish(),
  statusCheckRollup: z.array(rollupItem).nullish(),
});

const FAILED = new Set([
  'FAILURE',
  'ERROR',
  'CANCELLED',
  'TIMED_OUT',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE',
]);

/** One word for a pull request's checks: any failed, else any still going, else passing. */
export function summariseChecks(
  rollup: readonly z.infer<typeof rollupItem>[],
): PullRequestState['checks'] {
  if (rollup.length === 0) return 'none';
  let pending = false;
  for (const item of rollup) {
    const said = (item.conclusion || item.state || '').toUpperCase();
    if (FAILED.has(said)) return 'failing';
    const finished =
      item.status === undefined || item.status === null
        ? said !== 'PENDING' && said !== 'EXPECTED' && said !== ''
        : item.status.toUpperCase() === 'COMPLETED';
    if (!finished) pending = true;
  }
  return pending ? 'pending' : 'passing';
}

/** Reads gh's answer to `pr view --json`; undefined when it is not one. */
export function parsePullRequest(text: string): PullRequestState | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const read = viewed.safeParse(json);
  if (!read.success || !GITHUB_PR.test(read.data.url)) return undefined;
  const pr = read.data;
  const state = pr.state.toLowerCase();
  if (!(PR_STATES as readonly string[]).includes(state)) return undefined;
  const login = pr.mergedBy?.login;
  return {
    number: pr.number,
    url: pr.url,
    state: state as PullRequestState['state'],
    ...(pr.headRefOid != null && SHA.test(pr.headRefOid) && { head: pr.headRefOid }),
    checks: summariseChecks(pr.statusCheckRollup ?? []),
    ...(login !== undefined && LOGIN.test(login) && { merged_by: login }),
    ...(pr.mergedAt != null && { merged_at: pr.mergedAt }),
  };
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

// -----------------------------------------------------------------------------------------
// What gh last said, on this machine
// -----------------------------------------------------------------------------------------

const KNOWN_KEY = 'prs.json';
const knownFile = z.object({ prs: z.array(knownPullRequestSchema) });

/** The pull requests gh last reported, one per ticket; none when the file is missing or unreadable. */
export async function knownPullRequests(local: LocalStore): Promise<KnownPullRequest[]> {
  const text = await local.get(KNOWN_KEY);
  if (text === null) return [];
  try {
    const read = knownFile.safeParse(JSON.parse(text));
    return read.success ? read.data.prs : [];
  } catch {
    return [];
  }
}

export async function saveKnownPullRequests(
  local: LocalStore,
  prs: readonly KnownPullRequest[],
): Promise<void> {
  const sorted = [...prs].sort((a, b) => (a.ticket < b.ticket ? -1 : a.ticket > b.ticket ? 1 : 0));
  await local.set(KNOWN_KEY, `${JSON.stringify({ prs: sorted }, null, 2)}\n`);
}
