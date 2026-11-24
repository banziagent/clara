/**
 * Turns a parsed query into a test for one ticket. Everything that can be worked out once is
 * worked out here: patterns are lower-cased, `me`, `today` and the active sprint are looked
 * up, and each term becomes one small function. Testing a ticket then only runs functions.
 */
import { isRaw } from '../format/body.js';
import { ticketNumber } from '../model/ids.js';
import { PRIORITIES, STATUSES, TICKET_TYPES, type Ticket } from '../model/types.js';
import { matchesWhole, matchesWithin } from './glob.js';
import type {
  Query,
  QueryContext,
  QueryFlag,
  QueryKeyword,
  QueryNode,
  QueryOperator,
  QueryPresence,
  QueryTermField,
  QueryValue,
} from './types.js';

type Test = (ticket: Ticket) => boolean;

const ALWAYS: Test = () => true;
const NEVER: Test = () => false;
const DAY = 86_400_000;

/** The context, read once. */
interface Env {
  /** The moment of the query, in milliseconds since 1970 UTC. */
  now: number;
  /** The start of the UTC day that holds `now`. */
  today: number;
  /** The asker in lower case. */
  me: string | undefined;
  /** The active sprint in upper case. */
  activeSprint: string | undefined;
  isReady: Test;
  isStale: Test;
}

const COMPARE: Record<QueryOperator, (left: number, right: number) => boolean> = {
  ':': (left, right) => left === right,
  '<': (left, right) => left < right,
  '<=': (left, right) => left <= right,
  '>': (left, right) => left > right,
  '>=': (left, right) => left >= right,
};

/**
 * How a moment compares with a day or another stretch of time, `start` up to but not
 * including `end`. `:` means inside it, `<` before it starts and `>` after it ends.
 */
const AGAINST_RANGE: Record<QueryOperator, (at: number, start: number, end: number) => boolean> = {
  ':': (at, start, end) => at >= start && at < end,
  '<': (at, start) => at < start,
  '<=': (at, _start, end) => at < end,
  '>': (at, _start, end) => at >= end,
  '>=': (at, start) => at >= start,
};

function one(text: string | undefined): readonly string[] {
  return text === undefined ? [] : [text];
}

/** Fields with a fixed list of values, in the order comparisons use. */
const ENUMS: Partial<
  Record<QueryTermField, { order: readonly string[]; get: (ticket: Ticket) => string }>
> = {
  status: { order: STATUSES, get: (ticket) => ticket.status },
  type: { order: TICKET_TYPES, get: (ticket) => ticket.type },
  priority: { order: PRIORITIES, get: (ticket) => ticket.priority },
};

/**
 * Fields matched as text. `whole` fields must match from end to end (a name, a label);
 * the others match when the text occurs anywhere inside.
 */
const TEXTS: Partial<
  Record<QueryTermField, { whole: boolean; all: (ticket: Ticket) => readonly string[] }>
> = {
  assignee: { whole: true, all: (ticket) => one(ticket.assignee) },
  release: { whole: true, all: (ticket) => one(ticket.release) },
  label: { whole: true, all: (ticket) => ticket.labels },
  title: { whole: false, all: (ticket) => [ticket.title] },
  text: { whole: false, all: (ticket) => [ticket.id, ticket.title, ticket.body] },
  branch: { whole: false, all: (ticket) => one(ticket.branch) },
  pr: { whole: false, all: (ticket) => one(ticket.pr) },
};

/** Fields that hold ticket ids. */
const REFS: Partial<Record<QueryTermField, (ticket: Ticket) => readonly string[]>> = {
  id: (ticket) => [ticket.id],
  epic: (ticket) => one(ticket.epic),
  parent: (ticket) => one(ticket.parent),
  depends_on: (ticket) => ticket.depends_on,
};

/** Fields that hold a date or a date and time. */
const DATES: Partial<Record<QueryTermField, (ticket: Ticket) => string | undefined>> = {
  created: (ticket) => ticket.created,
  updated: (ticket) => ticket.updated,
  started: (ticket) => ticket.started,
  completed: (ticket) => ticket.completed,
  due: (ticket) => ticket.due,
};

/** What `field:none` tests. */
const EMPTY: Partial<Record<QueryTermField, Test>> = {
  assignee: (ticket) => ticket.assignee === undefined,
  epic: (ticket) => ticket.epic === undefined,
  parent: (ticket) => ticket.parent === undefined,
  sprint: (ticket) => ticket.sprint === undefined,
  release: (ticket) => ticket.release === undefined,
  depends_on: (ticket) => ticket.depends_on.length === 0,
};

/** What `has:` tests. `no:` is the opposite. */
const PRESENT: Record<QueryPresence, Test> = {
  assignee: (ticket) => ticket.assignee !== undefined,
  points: (ticket) => ticket.points !== undefined,
  labels: (ticket) => ticket.labels.length > 0,
  epic: (ticket) => ticket.epic !== undefined,
  parent: (ticket) => ticket.parent !== undefined,
  sprint: (ticket) => ticket.sprint !== undefined,
  release: (ticket) => ticket.release !== undefined,
  deps: (ticket) => ticket.depends_on.length > 0,
  due: (ticket) => ticket.due !== undefined,
  branch: (ticket) => ticket.branch !== undefined,
  pr: (ticket) => ticket.pr !== undefined,
  links: (ticket) => ticket.links.relates.length + ticket.links.duplicates.length > 0,
};

/** Held by the asker. Matches nothing when the context does not say who is asking. */
function mine(env: Env): Test {
  const me = env.me;
  return me === undefined ? NEVER : (ticket) => ticket.assignee?.toLowerCase() === me;
}

const FLAGS: Record<QueryFlag, (env: Env) => Test> = {
  ready: (env) => env.isReady,
  blocked: () => (ticket) => ticket.status === 'blocked',
  stale: (env) => env.isStale,
  mine,
  open: () => (ticket) => ticket.status !== 'done',
  done: () => (ticket) => ticket.status === 'done',
  // A due date lasts the whole UTC day, so a ticket is overdue once that day has ended.
  overdue: (env) => (ticket) =>
    ticket.status !== 'done' && Date.parse(ticket.due ?? '') + DAY <= env.now,
  unassigned: () => (ticket) => ticket.assignee === undefined,
  epic: () => (ticket) => ticket.type === 'epic',
  raw: () => isRaw,
};

/** A test that passes when any of `tests` passes. */
function anyOf(tests: readonly Test[]): Test {
  if (tests.length === 1) return tests[0] as Test;
  return (ticket) => {
    for (const test of tests) if (test(ticket)) return true;
    return false;
  };
}

/** A test on a date field. A ticket without the field never passes: its moment is NaN. */
function compileMoment(
  field: QueryTermField,
  operator: QueryOperator,
  value: Extract<QueryValue, { kind: 'date' | 'duration' }>,
  env: Env,
): Test {
  const read = DATES[field];
  if (!read) return NEVER;
  const at = (ticket: Ticket) => Date.parse(read(ticket) ?? '');
  if (value.kind === 'date') {
    const compare = AGAINST_RANGE[operator];
    const { start, end } = value;
    return (ticket) => compare(at(ticket), start, end);
  }
  const compare = COMPARE[operator];
  const { ms } = value;
  const { now } = env;
  // A duration measures the time left until a due date, and the age of everything else.
  return field === 'due'
    ? (ticket) => compare(at(ticket) - now, ms)
    : (ticket) => compare(now - at(ticket), ms);
}

function compileKeyword(
  field: QueryTermField,
  operator: QueryOperator,
  word: QueryKeyword,
  env: Env,
): Test {
  switch (word) {
    case 'me':
      return mine(env);
    case 'active': {
      const active = env.activeSprint;
      return active === undefined ? NEVER : (ticket) => ticket.sprint?.toUpperCase() === active;
    }
    case 'today': {
      const day = { kind: 'date', text: word, start: env.today, end: env.today + DAY } as const;
      return compileMoment(field, operator, day, env);
    }
    case 'none':
      return EMPTY[field] ?? NEVER;
  }
}

/** The test for one value of a term. A value its field cannot hold matches no ticket. */
function compileValue(
  field: QueryTermField,
  operator: QueryOperator,
  value: QueryValue,
  env: Env,
): Test {
  switch (value.kind) {
    case 'word': {
      const list = ENUMS[field];
      if (!list) return NEVER;
      const compare = COMPARE[operator];
      const wanted = list.order.indexOf(value.text);
      return (ticket) => compare(list.order.indexOf(list.get(ticket)), wanted);
    }
    case 'flag':
      return FLAGS[value.text](env);
    case 'presence': {
      const present = PRESENT[value.text];
      return field === 'no' ? (ticket) => !present(ticket) : present;
    }
    case 'keyword':
      return compileKeyword(field, operator, value.text, env);
    case 'pattern': {
      const source = TEXTS[field];
      if (!source) return NEVER;
      const parts = value.parts.map((part) => part.toLowerCase());
      const matches = source.whole ? matchesWhole : matchesWithin;
      return (ticket) => source.all(ticket).some((text) => matches(parts, text.toLowerCase()));
    }
    case 'ticket': {
      const refs = REFS[field];
      if (!refs) return NEVER;
      // A bare number is compared by number, a full id as text whatever the case.
      const { key, number } = value;
      const wanted = `${key}-${number}`.toUpperCase();
      const same =
        key === undefined
          ? (id: string) => ticketNumber(id) === number
          : (id: string) => id.toUpperCase() === wanted;
      return (ticket) => refs(ticket).some(same);
    }
    case 'sprint': {
      const wanted = value.text.toUpperCase();
      return (ticket) => ticket.sprint?.toUpperCase() === wanted;
    }
    case 'number': {
      const compare = COMPARE[operator];
      const wanted = value.value;
      return (ticket) => ticket.points !== undefined && compare(ticket.points, wanted);
    }
    case 'date':
    case 'duration':
      return compileMoment(field, operator, value, env);
  }
}

function compileNode(node: QueryNode, env: Env): Test {
  switch (node.kind) {
    case 'term':
      return anyOf(node.values.map((value) => compileValue(node.field, node.operator, value, env)));
    case 'not': {
      const test = compileNode(node.child, env);
      return (ticket) => !test(ticket);
    }
    case 'and': {
      const tests = node.children.map((child) => compileNode(child, env));
      return (ticket) => {
        for (const test of tests) if (!test(ticket)) return false;
        return true;
      };
    }
    case 'or':
      return anyOf(node.children.map((child) => compileNode(child, env)));
  }
}

/**
 * Compiles the filter of a query into a function that says whether a ticket matches.
 * Compile once and call the result for every ticket. `sort:` and `limit:` play no part here;
 * `runQuery` applies them.
 *
 * The context is read at compile time, so the result keeps the `now`, `me` and active sprint
 * it was compiled with. `isReady` and `isStale` are called for each ticket that reaches an
 * `is:ready` or `is:stale` term.
 */
export function compileQuery(query: Query, context: QueryContext): (ticket: Ticket) => boolean {
  if (query.filter === null) return ALWAYS;
  const now = context.now.getTime();
  return compileNode(query.filter, {
    now,
    today: Math.floor(now / DAY) * DAY,
    me: context.me?.toLowerCase(),
    activeSprint: context.activeSprint?.toUpperCase(),
    isReady: (ticket) => context.isReady(ticket),
    isStale: (ticket) => context.isStale(ticket),
  });
}
