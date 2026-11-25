/**
 * A ticket's pull request (D-162): a link to it, with what gh last said of it. Only an address
 * on github.com becomes a link; anything else the ticket names is shown as text. The state
 * always comes as a word beside its colour, never colour alone.
 */
import type { KnownPullRequest } from '../client/types.js';
import { PullRequestIcon } from '../icons.js';
import { useClara } from '../state/context.js';

const GITHUB = /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}\/pull\/[0-9]+$/;

const STATE_WORD: Record<KnownPullRequest['state'], string> = {
  open: 'Open',
  merged: 'Merged',
  closed: 'Closed',
};

const CHECKS_WORD: Record<KnownPullRequest['checks'], string | undefined> = {
  none: undefined,
  passing: 'checks passing',
  pending: 'checks running',
  failing: 'checks failing',
};

/** The words for a pull request's state, such as "Open, checks failing". */
export function pullRequestWords(known: KnownPullRequest): string {
  const checks = known.state === 'open' ? CHECKS_WORD[known.checks] : undefined;
  return checks === undefined ? STATE_WORD[known.state] : `${STATE_WORD[known.state]}, ${checks}`;
}

/** The tone of the state chip: failing checks or a closed request want a look. */
export function pullRequestTone(known: KnownPullRequest): string {
  if (known.state === 'merged') return 'pr-merged';
  if (known.state === 'closed' || known.checks === 'failing') return 'pr-trouble';
  if (known.checks === 'passing') return 'pr-good';
  return 'pr-open';
}

/** What gh last said of a ticket's pull request, when it answers for the one the ticket names. */
export function knownFor(
  prs: ReadonlyMap<string, KnownPullRequest>,
  ticket: string,
  pr: string | undefined,
): KnownPullRequest | undefined {
  const known = pr === undefined ? undefined : prs.get(ticket);
  return known?.ref === pr ? known : undefined;
}

export function PullRequest({
  ticket,
  pr,
  label,
}: {
  ticket: string;
  pr: string | undefined;
  /** The link's words when gh has said nothing yet. Default: the reference itself. */
  label?: string;
}) {
  const clara = useClara();
  if (pr === undefined) return null;
  const answered = knownFor(clara.store.prs.value, ticket, pr);
  const url = answered?.url ?? (GITHUB.test(pr) ? pr : undefined);
  const words = answered === undefined ? (label ?? pr) : `#${answered.number}`;
  return (
    <span class="pr">
      {url === undefined ? (
        <span class="pr-ref">{words}</span>
      ) : (
        <a class="pr-link" href={url} target="_blank" rel="noopener noreferrer">
          <PullRequestIcon size={14} />
          {words}
        </a>
      )}
      {answered === undefined ? null : (
        <span class={`pr-state ${pullRequestTone(answered)}`}>{pullRequestWords(answered)}</span>
      )}
    </span>
  );
}
