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
function tone(known: KnownPullRequest): string {
  if (known.state === 'merged') return 'pr-merged';
  if (known.state === 'closed' || known.checks === 'failing') return 'pr-trouble';
  if (known.checks === 'passing') return 'pr-good';
  return 'pr-open';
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
  const known = clara.store.prs.value.get(ticket);
  const answered = known?.ref === pr ? known : undefined;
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
        <span class={`pr-state ${tone(answered)}`}>{pullRequestWords(answered)}</span>
      )}
    </span>
  );
}
