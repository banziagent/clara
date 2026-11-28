/**
 * A ticket's pull request, as GitHub's own `gh` reports it (D-162). Clara asks with fixed
 * arguments and a reference it has checked: a number, or an address on github.com that names a
 * pull request. It holds no token: `gh` uses the person's own sign-in.
 *
 * What `gh` last said about each ticket's pull request is kept on this machine, in
 * `.clara/.local/prs.json`, so the board can show its state without asking GitHub on every read.
 */
import { z } from 'zod';
import type { LocalStore } from '../storage/types.js';

/** An address of a pull request on github.com. A repository is never named `.` or `..`. */
export const GITHUB_PR =
  /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/(?!\.{1,2}\/)[A-Za-z0-9._-]{1,100}\/pull\/[1-9][0-9]{0,8}$/;
const PR_NUMBER = /^[1-9][0-9]{0,8}$/;
/** A full commit id, the only head Clara passes to gh. */
export const SHA = /^[0-9a-f]{40}$/;
/** A GitHub login, as gh gives it; an app shows as `name[bot]`. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;

export const PR_STATES = ['open', 'merged', 'closed'] as const;
export const PR_CHECKS = ['passing', 'failing', 'pending', 'none'] as const;
/** At most this many checks are kept by name; the one word covers them all. */
export const NAMED_CHECKS = 30;

/** One of GitHub's checks on the pull request, by name, as the review room lists them. */
export const namedCheckSchema = z.object({
  name: z.string().min(1).max(100),
  result: z.enum(['passing', 'failing', 'pending']),
});
export type NamedCheck = z.infer<typeof namedCheckSchema>;

export const pullRequestStateSchema = z.object({
  number: z.number().int().min(1),
  /** Always an address on github.com: anything else gh said is left out. */
  url: z.string().regex(GITHUB_PR),
  state: z.enum(PR_STATES),
  /** The commit the pull request's branch is at. */
  head: z.string().regex(SHA).optional(),
  checks: z.enum(PR_CHECKS),
  /** Each check by name, failed ones first. */
  named: z.array(namedCheckSchema).max(NAMED_CHECKS).optional(),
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

const rollupItem = z.looseObject({
  __typename: z.string().optional(),
  /** A check run's name; a commit status names itself by `context`. */
  name: z.string().nullish(),
  context: z.string().nullish(),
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

type RollupItem = z.infer<typeof rollupItem>;

/** What one check came to: failed, still going, or passed. */
function resultOf(item: RollupItem): NamedCheck['result'] {
  const said = (item.conclusion || item.state || '').toUpperCase();
  if (FAILED.has(said)) return 'failing';
  const finished =
    item.status === undefined || item.status === null
      ? said !== 'PENDING' && said !== 'EXPECTED' && said !== ''
      : item.status.toUpperCase() === 'COMPLETED';
  return finished ? 'passing' : 'pending';
}

/** One word for a pull request's checks: any failed, else any still going, else passing. */
export function summariseChecks(rollup: readonly RollupItem[]): PullRequestState['checks'] {
  if (rollup.length === 0) return 'none';
  const results = rollup.map(resultOf);
  if (results.includes('failing')) return 'failing';
  return results.includes('pending') ? 'pending' : 'passing';
}

const ORDER: Record<NamedCheck['result'], number> = { failing: 0, pending: 1, passing: 2 };

/**
 * GitHub's checks by name, failed first, then running, then passed, each kept to one line of
 * plain text. A check with no name is left out; the summary word still counts it.
 */
export function namedChecks(rollup: readonly RollupItem[]): NamedCheck[] {
  const named: NamedCheck[] = [];
  for (const item of rollup) {
    const name = (item.name ?? item.context ?? '')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is taken out
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .trim()
      .slice(0, 100);
    if (name !== '') named.push({ name, result: resultOf(item) });
  }
  return named
    .sort((a, b) => ORDER[a.result] - ORDER[b.result] || a.name.localeCompare(b.name))
    .slice(0, NAMED_CHECKS);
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
    ...(() => {
      const named = namedChecks(pr.statusCheckRollup ?? []);
      return named.length === 0 ? {} : { named };
    })(),
    ...(login !== undefined && LOGIN.test(login) && { merged_by: login }),
    ...(pr.mergedAt != null && { merged_at: pr.mergedAt }),
  };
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
