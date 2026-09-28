import { describe, expect, it } from 'vitest';
import { PRIORITIES, STATUSES, TICKET_TYPES, type Ticket } from '../../../library/model/types.js';
import { parseQuery, runQuery } from '../../../library/query/index.js';
import { context, NOW, ticket } from './board.js';

const LABELS = ['urgent', 'wontfix', 'docs', 'area-auth', 'area-billing', 'area-search'];
const ASSIGNEES = ['agent:claude', 'agent:codex', 'ada', 'grace'];
const TITLES = ['Login form is slow', 'Rename a page', 'Search misses results', 'Update the guide'];

/** The same sequence of whole numbers on every run: a plain linear congruential generator. */
function sequence(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 8) % below;
  };
}

function board(count: number): Ticket[] {
  const next = sequence(20261116);
  const pick = <T>(list: readonly T[]): T => list[next(list.length)] as T;
  const tickets: Ticket[] = [];
  for (let number = 1; number <= count; number++) {
    const one = ticket(number, {
      title: `${pick(TITLES)} (${number})`,
      type: pick(TICKET_TYPES),
      status: pick(STATUSES),
      priority: pick(PRIORITIES),
      labels: [pick(LABELS), pick(LABELS)],
      rank: next(1_000_000).toString(36),
      sprint: `S${1 + next(3)}`,
      updated: new Date(NOW.getTime() - next(60) * 86_400_000).toISOString(),
      body: 'Steps to reproduce, what was expected, and what happened instead.',
    });
    if (next(4) > 0) one.assignee = pick(ASSIGNEES);
    if (next(5) > 0) one.points = next(9);
    tickets.push(one);
  }
  return tickets;
}

const QUERY =
  'status:todo,in_progress assignee:agent:* -label:wontfix points>=3 sprint:active text:login';

describe('speed', () => {
  it('runs a six-term query over 10,000 tickets in under 100 ms', () => {
    const tickets = board(10_000);
    const given = context();

    // The same question asked without the query language, to know the run did real work.
    const expected = tickets.filter(
      (one) =>
        (one.status === 'todo' || one.status === 'in_progress') &&
        one.assignee?.startsWith('agent:') === true &&
        !one.labels.includes('wontfix') &&
        (one.points ?? 0) >= 3 &&
        one.sprint === 'S2' &&
        one.title.toLowerCase().includes('login'),
    );
    expect(expected.length).toBeGreaterThan(20);

    const run = (): { found: Ticket[]; ms: number } => {
      const start = performance.now();
      const result = parseQuery(QUERY);
      const found = result.ok ? runQuery(result.query, tickets, given) : [];
      return { found, ms: performance.now() - start };
    };

    // The first run pays for the engine warming up, so it is not the one that is timed.
    const first = run();
    expect(first.found).toHaveLength(expected.length);
    expect(new Set(first.found)).toEqual(new Set(expected));

    const fastest = Math.min(...[1, 2, 3, 4, 5].map(() => run().ms));
    expect(fastest).toBeLessThan(100);
  });
});
