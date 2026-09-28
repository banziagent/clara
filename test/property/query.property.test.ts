/**
 * Properties of the query language. The parser is given to people and agents who type
 * anything, so it must answer every string; and the canonical text of a query, which saved
 * views store, must mean what the query meant.
 */

import { describe, expect, it } from 'vitest';
import { PRIORITIES, STATUSES, TICKET_TYPES, type Ticket } from '../../library/model/types.js';
import {
  compileQuery,
  formatQuery,
  MAX_QUERY_LENGTH,
  type ParseResult,
  parseQuery,
  QUERY_FLAGS,
  QUERY_PRESENCE,
  QUERY_SORT_KEYS,
  type Query,
  type QueryNode,
  type QuerySpan,
  runQuery,
  type SortKeyName,
  sortTickets,
} from '../../library/query/index.js';
import { fc } from '../helpers/property.js';
import { BOARD, context, NOW } from '../unit/query/board.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The asker is `ada`, S2 is the active sprint, and the two callbacks are simple rules. */
const GIVEN = context({
  isReady: (one) => one.status === 'todo' && one.depends_on.length === 0,
  isStale: (one) => one.status === 'in_progress' && one.updated < '2026-11-10',
});

// ---------------------------------------------------------------------------------------
// Tickets, drawn from small pools so that queries match often.
// ---------------------------------------------------------------------------------------

const moment = fc
  .integer({ min: -60 * 24 * 60, max: 2 * 24 * 60 })
  .map((minutes) => new Date(NOW.getTime() + minutes * MINUTE).toISOString());

const day = fc
  .integer({ min: -30, max: 30 })
  .map((days) => new Date(NOW.getTime() + days * DAY).toISOString().slice(0, 10));

const anyTicket: fc.Arbitrary<Ticket> = fc.record(
  {
    id: fc.integer({ min: 1, max: 60 }).map((number) => `GEN-${number}`),
    title: fc.constantFrom(
      'Login form rejects valid emails',
      'Rename the settings page',
      'Sign-in',
      'Password reset mail is slow',
      'Try passkeys',
      'a*b (draft)',
    ),
    type: fc.constantFrom(...TICKET_TYPES),
    status: fc.constantFrom(...STATUSES),
    priority: fc.constantFrom(...PRIORITIES),
    labels: fc.uniqueArray(
      fc.constantFrom('urgent', 'wontfix', 'docs', 'area-auth', 'area-billing', 'none'),
      { maxLength: 3 },
    ),
    depends_on: fc.uniqueArray(fc.constantFrom('GEN-1', 'GEN-2', 'GEN-3'), { maxLength: 2 }),
    links: fc.record({
      relates: fc.uniqueArray(fc.constantFrom('GEN-5'), { maxLength: 1 }),
      duplicates: fc.constant<string[]>([]),
    }),
    rank: fc.constantFrom('a', 'b', 'c', 'm', 'z', 'B', 'aa'),
    created: moment,
    updated: moment,
    body: fc.constantFrom('', 'The login form says the address is wrong.', 'Say "hi" first.'),
    points: fc.constantFrom(0, 1, 2, 3, 5, 8, 2.5),
    assignee: fc.constantFrom('ada', 'Ada', 'grace', 'agent:claude', 'agent:codex', 'none'),
    epic: fc.constantFrom('GEN-4', 'GEN-9'),
    parent: fc.constantFrom('GEN-4', 'GEN-2'),
    sprint: fc.constantFrom('S1', 'S2', 'S3'),
    release: fc.constantFrom('v0.1.0', 'v0.2.0', 'none'),
    due: day,
    branch: fc.constantFrom('clara/gen-2-guide', 'fix/login'),
    pr: fc.constantFrom('https://example.com/clara/pull/42', '#7'),
    started: moment,
    completed: moment,
  },
  {
    requiredKeys: [
      'id',
      'title',
      'type',
      'status',
      'priority',
      'labels',
      'depends_on',
      'links',
      'rank',
      'created',
      'updated',
      'body',
    ],
  },
);

/** A board: tickets with ids that differ, as on a real board. */
const anyBoard = fc.uniqueArray(anyTicket, { selector: (one) => one.id, maxLength: 20 });

// ---------------------------------------------------------------------------------------
// Trees of terms, and the text that spells them.
// ---------------------------------------------------------------------------------------

type Tree<Leaf> =
  | { kind: 'leaf'; leaf: Leaf }
  | { kind: 'not'; child: Tree<Leaf>; word: boolean }
  | { kind: 'and' | 'or'; children: Tree<Leaf>[]; joiner: string };

function trees<Leaf>(leaf: fc.Arbitrary<Leaf>): fc.Arbitrary<Tree<Leaf>> {
  const several = (one: fc.Arbitrary<Tree<Leaf>>) => fc.array(one, { minLength: 2, maxLength: 3 });
  return fc.letrec<{ tree: Tree<Leaf> }>((tie) => ({
    tree: fc.oneof(
      { maxDepth: 3 },
      leaf.map((one): Tree<Leaf> => ({ kind: 'leaf', leaf: one })),
      fc.record({ kind: fc.constant('not' as const), child: tie('tree'), word: fc.boolean() }),
      fc.record({
        kind: fc.constant('and' as const),
        children: several(tie('tree')),
        joiner: fc.constantFrom(' ', '  ', ' and ', ' AND '),
      }),
      fc.record({
        kind: fc.constant('or' as const),
        children: several(tie('tree')),
        joiner: fc.constantFrom(' or ', ' OR ', '  Or '),
      }),
    ),
  })).tree;
}

/** Query text for a tree, with parentheses only where the grammar needs them. */
function render<Leaf>(tree: Tree<Leaf>, text: (leaf: Leaf) => string): string {
  if (tree.kind === 'leaf') return text(tree.leaf);
  if (tree.kind === 'not') {
    const inner = render(tree.child, text);
    const operand = tree.child.kind === 'and' || tree.child.kind === 'or' ? `(${inner})` : inner;
    return tree.word ? `not ${operand}` : `-${operand}`;
  }
  return tree.children
    .map((child) => {
      const inner = render(child, text);
      return tree.kind === 'and' && child.kind === 'or' ? `(${inner})` : inner;
    })
    .join(tree.joiner);
}

/** A term the test can also decide by itself, without the query language. */
interface Simple {
  text: string;
  test(one: Ticket): boolean;
}

const numberOf = (one: Ticket): number => Number(one.id.slice(4));

const SIMPLE: Simple[] = [
  { text: 'status:todo', test: (one) => one.status === 'todo' },
  {
    text: 'status:in_progress,in_review',
    test: (one) => one.status === 'in_progress' || one.status === 'in_review',
  },
  { text: 'type:bug', test: (one) => one.type === 'bug' },
  { text: 'priority<=p1', test: (one) => one.priority === 'p0' || one.priority === 'p1' },
  { text: 'priority>p2', test: (one) => one.priority === 'p3' },
  { text: 'label:wontfix', test: (one) => one.labels.includes('wontfix') },
  { text: 'label:area-*', test: (one) => one.labels.some((label) => label.startsWith('area-')) },
  { text: 'points>=3', test: (one) => one.points !== undefined && one.points >= 3 },
  { text: 'points<2.5', test: (one) => one.points !== undefined && one.points < 2.5 },
  { text: 'no:assignee', test: (one) => one.assignee === undefined },
  { text: 'has:deps', test: (one) => one.depends_on.length > 0 },
  { text: 'has:links', test: (one) => one.links.relates.length > 0 },
  { text: 'sprint:active', test: (one) => one.sprint === 'S2' },
  { text: 'sprint:1,none', test: (one) => one.sprint === 'S1' || one.sprint === undefined },
  { text: 'assignee:agent:*', test: (one) => one.assignee?.startsWith('agent:') === true },
  { text: 'assignee:me', test: (one) => one.assignee?.toLowerCase() === 'ada' },
  { text: 'epic:none', test: (one) => one.epic === undefined },
  { text: 'epic:4', test: (one) => one.epic === 'GEN-4' },
  { text: 'depends_on:GEN-1', test: (one) => one.depends_on.includes('GEN-1') },
  { text: 'id:1,2,3,GEN-10', test: (one) => [1, 2, 3, 10].includes(numberOf(one)) },
  { text: 'is:done', test: (one) => one.status === 'done' },
  { text: 'is:ready', test: (one) => one.status === 'todo' && one.depends_on.length === 0 },
  { text: 'due<2026-11-20', test: (one) => one.due !== undefined && one.due < '2026-11-20' },
  { text: 'due:today', test: (one) => one.due === '2026-11-16' },
  { text: 'updated<7d', test: (one) => NOW.getTime() - Date.parse(one.updated) < 7 * DAY },
  {
    text: 'started>=2026-11-10',
    test: (one) => one.started !== undefined && one.started >= '2026-11-10',
  },
  {
    text: 'login',
    test: (one) =>
      [one.id, one.title, one.body].some((part) => part.toLowerCase().includes('login')),
  },
  { text: 'title:"a\\*b (draft)"', test: (one) => one.title === 'a*b (draft)' },
];

function holds(tree: Tree<Simple>, one: Ticket): boolean {
  if (tree.kind === 'leaf') return tree.leaf.test(one);
  if (tree.kind === 'not') return !holds(tree.child, one);
  if (tree.kind === 'and') return tree.children.every((child) => holds(child, one));
  return tree.children.some((child) => holds(child, one));
}

const simpleTree = trees(fc.constantFrom(...SIMPLE));

// ---------------------------------------------------------------------------------------
// Valid terms in every spelling the language accepts.
// ---------------------------------------------------------------------------------------

const field = (...names: string[]) =>
  fc.constantFrom(...names.flatMap((name) => [name, name.toUpperCase()]));
const list = (value: fc.Arbitrary<string>, most = 3) =>
  fc.array(value, { minLength: 1, maxLength: most }).map((values) => values.join(','));
const term = (
  name: fc.Arbitrary<string>,
  operator: fc.Arbitrary<string>,
  value: fc.Arbitrary<string>,
) => fc.tuple(name, operator, value).map((parts) => parts.join(''));

const match = fc.constantFrom(':', '=');
const order = fc.constantFrom('<', '<=', '>', '>=');
const compare = fc.constantFrom(':', '=', '<', '<=', '>', '>=');
const dateField = field('created', 'updated', 'started', 'completed', 'due');

const anyTerm: fc.Arbitrary<string> = fc.oneof(
  term(field('status'), match, list(fc.constantFrom(...STATUSES, 'TODO', 'In_Progress'))),
  term(field('type'), match, list(fc.constantFrom(...TICKET_TYPES, 'Bug'))),
  term(field('priority'), match, list(fc.constantFrom(...PRIORITIES, 'P1'))),
  term(field('priority'), order, fc.constantFrom(...PRIORITIES)),
  term(
    field('assignee'),
    match,
    list(
      fc.constantFrom(
        'me',
        'ME',
        'none',
        'ada',
        'Ada',
        '@grace',
        'agent:*',
        'agent:cl*',
        '*a*',
        '"none"',
        '"me"',
        '"agent:claude"',
      ),
    ),
  ),
  term(
    field('label', 'labels'),
    match,
    list(fc.constantFrom('urgent', 'area-*', '"wontfix"', '*o*', 'none', 'DOCS')),
  ),
  term(
    field('depends_on', 'needs', 'deps'),
    match,
    list(fc.constantFrom('GEN-1', 'gen-2', '3', '#1', 'none')),
  ),
  term(field('id'), match, list(fc.constantFrom('1', '2', 'GEN-3', 'gen-4', '#5', '12'))),
  term(field('epic', 'parent'), match, list(fc.constantFrom('GEN-4', '4', '#9', 'none', 'NONE'))),
  term(field('sprint'), match, list(fc.constantFrom('active', 'Active', 'none', 'S2', 's1', '3'))),
  term(
    field('release'),
    match,
    list(fc.constantFrom('v0.2.0', 'v0.*', 'none', '"none"', 'V0.1.0')),
  ),
  term(field('points'), compare, fc.constantFrom('0', '3', '5', '2.5', '03', '8.0')),
  term(field('points'), match, list(fc.constantFrom('0', '3', '2.5'))),
  term(
    field('title', 'text', 'branch', 'pr'),
    match,
    list(
      fc.constantFrom(
        'login',
        '"login form"',
        'log*rm',
        '"a\\*b"',
        '"(draft)"',
        'pull/42',
        'gen-*',
        'Sign-in',
        '"say \\"hi\\""',
        'it"s',
        'back\\slash',
      ),
      2,
    ),
  ),
  fc.constantFrom('login', '"sign in"', 'passkeys', 'reset,form', 'a*b', 'GEN-1', '"or"', '#7'),
  term(
    dateField,
    compare,
    fc.constantFrom(
      '2026-11-16',
      'today',
      'TODAY',
      '2026-11-16T09:00Z',
      '2026-11-10t08:00:00.000+02:00',
      '2026-11-01T00:00',
    ),
  ),
  term(dateField, match, list(fc.constantFrom('2026-11-16', 'today', '2026-11-05'))),
  term(dateField, order, fc.constantFrom('7d', '36h', '90m', '1w', '0d', '07d')),
  term(field('is'), match, list(fc.constantFrom(...QUERY_FLAGS, 'READY'))),
  term(
    field('has', 'no'),
    match,
    list(fc.constantFrom(...QUERY_PRESENCE, 'label', 'depends_on', 'needs', 'Deps')),
  ),
);

const anySort = fc.array(fc.tuple(fc.constantFrom(...QUERY_SORT_KEYS), fc.boolean()), {
  maxLength: 3,
});

function sortText(keys: [SortKeyName, boolean][]): string {
  if (keys.length === 0) return '';
  return `sort:${keys.map(([key, descending]) => (descending ? `-${key}` : key)).join(',')}`;
}

/** A whole valid query: a tree of terms with `sort:` and `limit:` on either side of it. */
const anyQueryText = fc
  .record({
    tree: trees(anyTerm),
    sort: anySort,
    limit: fc.option(fc.integer({ min: 1, max: 12 }), { nil: undefined }),
    wrapped: fc.boolean(),
    first: fc.boolean(),
  })
  .map(({ tree, sort, limit, wrapped, first }) => {
    const shaped = sort.length > 0 || limit !== undefined;
    const inner = render(tree, (text) => text);
    const filter = wrapped || (shaped && tree.kind === 'or') ? `(${inner})` : inner;
    const shape = [sortText(sort), limit === undefined ? '' : `limit:${limit}`].filter(Boolean);
    return (first ? [...shape, filter] : [filter, ...shape]).join(' ');
  });

// ---------------------------------------------------------------------------------------
// Text that is mostly not a query.
// ---------------------------------------------------------------------------------------

const PIECES = [
  ' ',
  ' ',
  '(',
  ')',
  '-',
  'or',
  'and',
  'not',
  ' or ',
  ':',
  '<',
  '<=',
  '>',
  '>=',
  '=',
  '!=',
  ',',
  '"',
  '\\',
  '*',
  'status',
  'priority',
  'assignee',
  'label',
  'points',
  'updated',
  'due',
  'sprint',
  'epic',
  'id',
  'text',
  'is',
  'has',
  'no',
  'sort',
  'limit',
  'todo',
  'p1',
  'me',
  'none',
  'active',
  'today',
  'ready',
  'deps',
  'rank',
  '-priority',
  '7d',
  '7D',
  '3',
  '0',
  '2.5',
  '2026-11-16',
  'T09:00Z',
  'GEN-4',
  'S2',
  'agent:*',
  'x',
  '\t',
  '\n',
  '\u00e9',
  '\u{1F600}',
];

const soup = fc.array(fc.constantFrom(...PIECES), { maxLength: 14 }).map((parts) => parts.join(''));
const tooLong = fc
  .integer({ min: 1990, max: 2010 })
  .map((length) => 'ab '.repeat(length).slice(0, length));
const tooDeep = fc
  .integer({ min: 45, max: 55 })
  .map((depth) => `${'('.repeat(depth)}a${')'.repeat(depth)}`);

/** A node sits inside the span it was read from, and its children sit inside it. */
function checkNode(node: QueryNode, within: QuerySpan): void {
  expect(Number.isInteger(node.position) && Number.isInteger(node.length)).toBe(true);
  expect(node.length).toBeGreaterThan(0);
  expect(node.position).toBeGreaterThanOrEqual(within.position);
  expect(node.position + node.length).toBeLessThanOrEqual(within.position + within.length);
  if (node.kind === 'term') {
    expect(node.values.length).toBeGreaterThan(0);
  } else if (node.kind === 'not') {
    expect(node.child.kind).not.toBe('not');
    checkNode(node.child, node);
  } else {
    expect(node.children.length).toBeGreaterThan(1);
    for (const child of node.children) checkNode(child, node);
  }
}

/** The ids of the tickets a query returns from the hand-built board. */
const found = (query: Query): string[] => runQuery(query, BOARD, GIVEN).map((one) => one.id);

/** Whatever the text, the answer is a query or an error, and each is complete. */
function checkResult(input: string, result: ParseResult): void {
  if (!result.ok) {
    const { message, position, length } = result.error;
    expect(message.length).toBeGreaterThan(0);
    expect(Number.isInteger(position) && Number.isInteger(length)).toBe(true);
    expect(position).toBeGreaterThanOrEqual(0);
    expect(length).toBeGreaterThanOrEqual(0);
    expect(position + length).toBeLessThanOrEqual(input.length);
    if ('suggestion' in result.error) expect(typeof result.error.suggestion).toBe('string');
    return;
  }
  const { query } = result;
  expect(query.source).toBe(input);
  if (query.filter) checkNode(query.filter, { position: 0, length: input.length });
  if ('limit' in query) expect(Number.isInteger(query.limit) && Number(query.limit) > 0).toBe(true);
  for (const key of query.sort) expect(QUERY_SORT_KEYS).toContain(key.key);

  // Text that happens to be a query keeps its meaning when it is written out again. The
  // canonical text names the field of every bare word, so it can come out over the limit.
  const canonical = formatQuery(query);
  const again = parseQuery(canonical);
  if (canonical.length > MAX_QUERY_LENGTH) {
    expect(again.ok).toBe(false);
    return;
  }
  expect(again.ok ? formatQuery(again.query) : again.error).toBe(canonical);
  if (again.ok) expect(found(again.query)).toEqual(found(query));
}

function must(text: string): Query {
  const result = parseQuery(text);
  if (!result.ok) throw new Error(`"${text}" did not parse: ${result.error.message}`);
  return result.query;
}

// ---------------------------------------------------------------------------------------

describe('parseQuery', () => {
  it('answers any string without throwing', () => {
    const anyString = fc.oneof(
      fc.string({ maxLength: 40 }),
      fc.string({ unit: 'binary', maxLength: 40 }),
      fc.string({ unit: 'grapheme', maxLength: 40 }),
    );
    fc.assert(fc.property(anyString, (input) => checkResult(input, parseQuery(input))));
  });

  it('answers any string built from the pieces of the language', () => {
    fc.assert(fc.property(soup, (input) => checkResult(input, parseQuery(input))));
  });

  it('answers text that is nearly a query, too long, or too deep', () => {
    const nearly = fc
      .tuple(anyQueryText, fc.nat(), fc.constantFrom(...PIECES))
      .map(([text, at, piece]) => {
        const cut = at % (text.length + 1);
        return text.slice(0, cut) + piece + text.slice(cut);
      });
    const input = fc.oneof(
      { arbitrary: nearly, weight: 8 },
      { arbitrary: tooLong, weight: 1 },
      { arbitrary: tooDeep, weight: 1 },
    );
    fc.assert(fc.property(input, (text) => checkResult(text, parseQuery(text))));
  });
});

describe('formatQuery', () => {
  it('writes a query that parses again and finds the same tickets', () => {
    const givens = fc.record(
      { me: fc.constantFrom('ada', 'agent:claude'), activeSprint: fc.constantFrom('S1', 'S2') },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(anyQueryText, anyBoard, givens, (text, board, who) => {
        const given = { ...GIVEN, me: undefined, activeSprint: undefined, ...who };
        const query = must(text);
        const canonical = formatQuery(query);
        const again = must(canonical);

        expect(formatQuery(again)).toBe(canonical);
        expect(again.sort).toEqual(query.sort);
        expect(again.limit).toBe(query.limit);

        const before = compileQuery(query, given);
        const after = compileQuery(again, given);
        for (const one of board) expect(after(one)).toBe(before(one));
        expect(runQuery(again, board, given)).toEqual(runQuery(query, board, given));
      }),
    );
  });
});

describe('compileQuery', () => {
  it('agrees with deciding the same tree of terms by hand', () => {
    fc.assert(
      fc.property(simpleTree, anyBoard, (tree, board) => {
        const text = render(tree, (leaf) => leaf.text);
        const matches = compileQuery(must(text), GIVEN);
        for (const one of board) expect(matches(one)).toBe(holds(tree, one));
      }),
    );
  });
});

/** Whether a ticket has the value a sort key orders by. */
const PRESENT: Record<SortKeyName, (one: Ticket) => boolean> = {
  priority: () => true,
  rank: () => true,
  created: () => true,
  updated: () => true,
  id: () => true,
  title: () => true,
  status: () => true,
  type: () => true,
  started: (one) => one.started !== undefined,
  completed: (one) => one.completed !== undefined,
  due: (one) => one.due !== undefined,
  points: (one) => one.points !== undefined,
  assignee: (one) => one.assignee !== undefined,
  sprint: (one) => one.sprint !== undefined,
};

/** The sort keys whose order the test can state in one line. */
const PLAIN: Partial<Record<SortKeyName, (one: Ticket) => number | string>> = {
  priority: (one) => PRIORITIES.indexOf(one.priority),
  rank: (one) => one.rank,
  id: numberOf,
  points: (one) => one.points ?? 0,
  due: (one) => one.due ?? '',
  created: (one) => one.created,
};

describe('runQuery', () => {
  it('returns some of the tickets it was given, in one fixed order, cut to the limit', () => {
    const shuffled = anyBoard.chain((board) =>
      fc.tuple(fc.constant(board), fc.shuffledSubarray(board, { minLength: board.length })),
    );
    const limits = fc.option(fc.integer({ min: 1, max: 12 }), { nil: undefined });
    fc.assert(
      fc.property(simpleTree, anySort, limits, shuffled, (tree, keys, limit, [board, mixed]) => {
        const filter = `(${render(tree, (leaf) => leaf.text)}) ${sortText(keys)}`;
        const whole = must(filter);
        const cut = must(limit === undefined ? filter : `${filter} limit:${limit}`);
        const all = runQuery(whole, board, GIVEN);
        const some = runQuery(cut, board, GIVEN);

        // Exactly the tickets that match, each once, and the very objects that came in.
        const matching = board.filter((one) => holds(tree, one));
        expect(all).toHaveLength(matching.length);
        expect(matching.every((one) => all.includes(one))).toBe(true);

        // The limit keeps the first tickets of the order.
        expect(some).toEqual(all.slice(0, limit ?? all.length));
        expect(some.length).toBeLessThanOrEqual(limit ?? board.length);

        // The order does not depend on the order the tickets came in.
        expect(runQuery(whole, mixed, GIVEN)).toEqual(all);
        expect(sortTickets(matching, whole.sort)).toEqual(all);

        // It is one order: any two tickets sort the same way alone as they do in the crowd.
        const agree = all.every((one, index) =>
          all.slice(index + 1).every((later) => sortTickets([later, one], whole.sort)[0] === one),
        );
        expect(agree).toBe(true);

        // Tickets without the first key come last, and the rest follow its direction.
        const [key, descending] = keys[0] ?? ['priority', false];
        const present = all.filter(PRESENT[key]);
        expect(all.slice(0, present.length)).toEqual(present);
        const value = PLAIN[key];
        if (value) {
          const values = present.map(value);
          const expected = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
          expect(values).toEqual(descending ? expected.reverse() : expected);
        }
      }),
    );
  });
});
