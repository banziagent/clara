/**
 * The code `clara sync` linked to a ticket (D12): the branches named after it and the commits
 * that name it, newest first. It shows what git said and nothing else, so it cannot be wrong
 * about the repository; it is only as fresh as the last sync.
 */
import type { TicketDetail } from '../../client/types.js';
import { plural, shortDate } from '../../lib/format.js';

type Code = TicketDetail['code'];

/** Whether sync has linked anything to the ticket. */
export function hasCode(code: Code | undefined): code is Code {
  return code !== undefined && code.commit_count + code.branches.length > 0;
}

export function CodeLinks({ id, code }: { id: string; code: Code }) {
  const older = code.commit_count - code.commits.length;
  return (
    <>
      {code.branches.length === 0 ? null : (
        <div class="link-group">
          <h4 class="link-group-title">{code.branches.length === 1 ? 'Branch' : 'Branches'}</h4>
          <ul class="code-branches">
            {code.branches.map((name) => (
              <li key={name}>
                <code class="code-branch">{name}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {code.commits.length === 0 ? null : (
        <div class="link-group">
          <h4 class="link-group-title">Commits</h4>
          <ul class="code-commits">
            {code.commits.map((commit) => (
              <li key={commit.sha} class="code-commit">
                <code class="code-sha" title={commit.sha}>
                  {commit.sha.slice(0, 7)}
                </code>
                <span class="code-subject">{commit.subject}</span>
                <span class="code-by">
                  {[commit.author, commit.at === '' ? '' : shortDate(commit.at)]
                    .filter((part) => part !== '')
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
          {older > 0 ? (
            <p class="panel-none">
              And {plural(older, 'older commit')}: <code>git log --grep={id}</code> lists them all.
            </p>
          ) : null}
        </div>
      )}
    </>
  );
}
