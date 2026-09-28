/**
 * A tiny ticket builder and a small hand-built board for the query tests. Every expected
 * result in those tests was worked out by hand from the table below.
 */
import type { Ticket } from '../../../library/model/types.js';
import {
  compileQuery,
  parseQuery,
  type Query,
  type QueryContext,
  type QueryError,
  runQuery,
} from '../../../library/query/index.js';

/** Monday 16 November 2026, noon UTC. Every test uses this moment as "now". */
export const NOW = new Date('2026-11-16T12:00:00.000Z');

/** A valid ticket `GEN-<number>` with the given fields changed. */
export function ticket(number: number, fields: Partial<Ticket> = {}): Ticket {
  return {
    id: `GEN-${number}`,
    title: `Ticket ${number}`,
    type: 'task',
    status: 'todo',
    priority: 'p2',
    labels: [],
    depends_on: [],
    links: { relates: [], duplicates: [] },
    rank: 'm',
    created: '2026-11-01T09:00:00.000Z',
    updated: '2026-11-01T09:00:00.000Z',
    body: '',
    ...fields,
  };
}

/** A context where the asker is `ada`, sprint S2 is active, and nothing is ready or stale. */
export function context(fields: Partial<QueryContext> = {}): QueryContext {
  return {
    now: NOW,
    me: 'ada',
    activeSprint: 'S2',
    key: 'GEN',
    isReady: () => false,
    isStale: () => false,
    ...fields,
  };
}

/*
 * id  type   status       pri  labels             pts  assignee      sprint  epic   depends_on  due
 * 1   bug    todo         p0   urgent, area-auth  5    agent:claude  S2      GEN-4  -           11-20
 * 2   story  in_progress  p1   docs               3    agent:codex   S2      GEN-4  1           -
 * 3   task   todo         p2   wontfix            3    agent:claude  S2      -      -           -
 * 4   epic   backlog      p1   -                  -    -             -       -      -           -
 * 5   bug    blocked      p3   wontfix            8    agent:claude  S1      GEN-4  1, 2        11-10
 * 6   chore  done         p2   urgent             2    ada           S2      -      -           11-05
 * 7   spike  in_review    p2   -                  -    -             -       -      -           -
 * 8   bug    in_progress  p1   -                  5    Ada           S2      GEN-4  -           12-05
 */
export const BOARD: readonly Ticket[] = [
  ticket(1, {
    title: 'Login form rejects valid emails',
    type: 'bug',
    priority: 'p0',
    labels: ['urgent', 'area-auth'],
    points: 5,
    assignee: 'agent:claude',
    sprint: 'S2',
    epic: 'GEN-4',
    due: '2026-11-20',
    rank: 'a',
    updated: '2026-11-15T10:00:00.000Z',
    body: 'The login form says the address is wrong.',
  }),
  ticket(2, {
    title: 'Write the onboarding guide',
    type: 'story',
    status: 'in_progress',
    priority: 'p1',
    labels: ['docs'],
    points: 3,
    assignee: 'agent:codex',
    sprint: 'S2',
    epic: 'GEN-4',
    depends_on: ['GEN-1'],
    rank: 'b',
    branch: 'clara/gen-2-onboarding-guide',
    created: '2026-11-02T09:00:00.000Z',
    updated: '2026-11-16T08:00:00.000Z',
    started: '2026-11-14T08:00:00.000Z',
  }),
  ticket(3, {
    title: 'Rename the settings page',
    labels: ['wontfix'],
    points: 3,
    assignee: 'agent:claude',
    sprint: 'S2',
    parent: 'GEN-2',
    rank: 'c',
    created: '2026-11-03T09:00:00.000Z',
    updated: '2026-11-03T09:00:00.000Z',
  }),
  ticket(4, {
    title: 'Sign-in',
    type: 'epic',
    status: 'backlog',
    priority: 'p1',
    rank: 'd',
    created: '2026-09-20T09:00:00.000Z',
    updated: '2026-10-01T09:00:00.000Z',
  }),
  ticket(5, {
    title: 'Login form loses focus',
    type: 'bug',
    status: 'blocked',
    priority: 'p3',
    labels: ['wontfix'],
    points: 8,
    assignee: 'agent:claude',
    sprint: 'S1',
    epic: 'GEN-4',
    depends_on: ['GEN-1', 'GEN-2'],
    due: '2026-11-10',
    rank: 'e',
    blocked_reason: 'The design is not decided.',
    blocked_question: 'Should focus move to the first field?',
  }),
  ticket(6, {
    title: 'Upgrade the linter',
    type: 'chore',
    status: 'done',
    labels: ['urgent'],
    points: 2,
    assignee: 'ada',
    sprint: 'S2',
    due: '2026-11-05',
    rank: 'f',
    pr: 'https://example.com/clara/pull/42',
    updated: '2026-11-12T15:00:00.000Z',
    started: '2026-11-11T09:00:00.000Z',
    completed: '2026-11-12T15:00:00.000Z',
  }),
  ticket(7, {
    title: 'Try passkeys',
    type: 'spike',
    status: 'in_review',
    release: 'v0.2.0',
    links: { relates: ['GEN-1'], duplicates: [] },
    rank: 'g',
    updated: '2026-11-10T09:00:00.000Z',
  }),
  ticket(8, {
    title: 'Password reset mail is slow',
    type: 'bug',
    status: 'in_progress',
    priority: 'p1',
    points: 5,
    assignee: 'Ada',
    sprint: 'S2',
    epic: 'GEN-4',
    due: '2026-12-05',
    rank: 'h',
    updated: '2026-11-16T11:00:00.000Z',
    started: '2026-11-16T09:00:00.000Z',
    body: 'People give up and try the login form again.',
  }),
];

/** Parses text that the test expects to be a valid query. */
export function parsed(text: string): Query {
  const result = parseQuery(text);
  if (!result.ok) throw new Error(`"${text}" did not parse: ${result.error.message}`);
  return result.query;
}

/** Parses text that the test expects to be refused. */
export function refused(text: string): QueryError {
  const result = parseQuery(text);
  if (result.ok) throw new Error(`"${text}" parsed, and the test expected an error`);
  return result.error;
}

/** The numbers of the tickets the filter of a query matches, in the order they were given. */
export function matching(
  text: string,
  tickets: readonly Ticket[] = BOARD,
  given: QueryContext = context(),
): number[] {
  const matches = compileQuery(parsed(text), given);
  return tickets.filter((one) => matches(one)).map(numberOf);
}

/** The numbers of the tickets a whole query returns: filtered, sorted and cut to its limit. */
export function running(
  text: string,
  tickets: readonly Ticket[] = BOARD,
  given: QueryContext = context(),
): number[] {
  return runQuery(parsed(text), tickets, given).map(numberOf);
}

function numberOf(one: Ticket): number {
  return Number(one.id.slice(one.id.indexOf('-') + 1));
}
