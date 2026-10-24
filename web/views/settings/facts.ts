/**
 * The settings page's sums, apart from the page so that each is tested without a browser. A
 * list setting (people, checks) is sent whole, worked out from the settings as the board has
 * them when it is sent, so an item changed elsewhere since the page drew is not put back.
 */
import type { Config } from '../../client/types.js';

export type Check = Config['checks'][number];
export type ReviewMode = Config['review']['mode'];

/** Who approves work in review, in the order the page offers it, said as what happens. */
export const REVIEW_CHOICES: readonly { mode: ReviewMode; title: string; help: string }[] = [
  {
    mode: 'human',
    title: 'People approve',
    help: 'Work in review waits for a person to approve it.',
  },
  {
    mode: 'agent',
    title: 'Agents approve too',
    help: 'A person or an agent may approve. An agent never approves its own work.',
  },
  {
    mode: 'gates',
    title: 'Passing checks approve',
    help: 'Clara approves work once every check has passed on the commit it was handed in on. A person may still approve.',
  },
];

/** The statuses a work-in-progress limit is offered for; one set by hand on another shows too. */
const LIMITED = ['todo', 'in_progress', 'blocked', 'in_review'] as const;
const STATUS_ORDER = ['backlog', 'todo', 'in_progress', 'blocked', 'in_review', 'done'];

export function limitStatuses(limits: Config['wip_limits']): string[] {
  const shown = new Set<string>(LIMITED);
  for (const status of Object.keys(limits)) shown.add(status);
  return STATUS_ORDER.filter((status) => shown.has(status));
}

/**
 * A number typed in a field: `undefined` for an empty field (back to the default, or no
 * limit), else the number, or `NaN` for anything else, which the board refuses in its words.
 */
export function numberOf(text: string): number | undefined {
  const trimmed = text.trim();
  return trimmed === '' ? undefined : Number(trimmed);
}

/** The people with one more, or `undefined` when they are on the list already. */
export function withPerson(people: readonly string[], name: string): string[] | undefined {
  if (people.includes(name)) return undefined;
  return [...people, name];
}

/** The checks with one changed, found by its name; `undefined` when it is gone. */
export function withCheck(
  checks: readonly Check[],
  name: string,
  change: Partial<Check>,
): Check[] | undefined {
  if (!checks.some((check) => check.name === name)) return undefined;
  return checks.map((check) => (check.name === name ? { ...check, ...change } : check));
}

/** Why a check by this name cannot be added, or `undefined` when it can. */
export function takenCheckName(checks: readonly Check[], name: string): string | undefined {
  const wanted = name.trim();
  if (wanted === '' || !checks.some((check) => check.name === wanted)) return undefined;
  return `There is a check called ${wanted} already.`;
}
