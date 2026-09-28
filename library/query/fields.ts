/**
 * The one table of fields. The parser checks terms against it, autocomplete can list it,
 * and the field reference in `docs/QUERY.md` is written from it (a test keeps the two equal).
 */
import { PRIORITIES, STATUSES, TICKET_TYPES } from '../model/types.js';
import {
  QUERY_FLAGS,
  QUERY_OPERATORS,
  QUERY_PRESENCE,
  QUERY_SORT_KEYS,
  type QueryFieldInfo,
  type QueryFieldName,
  type QueryOperator,
  type QueryPresence,
} from './types.js';

const MATCH: readonly QueryOperator[] = [':'];
const COMPARE: readonly QueryOperator[] = QUERY_OPERATORS;

/** A full record on purpose: adding a field name without describing it does not compile. */
const TABLE: Record<QueryFieldName, Omit<QueryFieldInfo, 'name'>> = {
  status: {
    aliases: [],
    kind: 'enum',
    operators: MATCH,
    values: STATUSES,
    description: 'The column the ticket is in.',
    example: 'status:todo,in_progress',
  },
  type: {
    aliases: [],
    kind: 'enum',
    operators: MATCH,
    values: TICKET_TYPES,
    description: 'The kind of ticket.',
    example: 'type:bug',
  },
  priority: {
    aliases: [],
    kind: 'enum',
    operators: COMPARE,
    values: PRIORITIES,
    description: 'How urgent the ticket is. p0 is the most urgent, so `priority<=p1` is p0 or p1.',
    example: 'priority<=p1',
  },
  assignee: {
    aliases: [],
    kind: 'person',
    operators: MATCH,
    values: ['me', 'none'],
    description: 'Who holds the ticket: a person, or an agent written as `agent:name`.',
    example: 'assignee:agent:*',
  },
  label: {
    aliases: ['labels'],
    kind: 'list',
    operators: MATCH,
    values: [],
    description: 'A label on the ticket.',
    example: 'label:area-*',
  },
  depends_on: {
    aliases: ['needs', 'deps'],
    kind: 'ticket',
    operators: MATCH,
    values: ['none'],
    description: 'A ticket this one depends on.',
    example: 'depends_on:GEN-4',
  },
  id: {
    aliases: [],
    kind: 'ticket',
    operators: MATCH,
    values: [],
    description: 'The ticket itself, by number or by full id.',
    example: 'id:12,GEN-14',
  },
  epic: {
    aliases: [],
    kind: 'ticket',
    operators: MATCH,
    values: ['none'],
    description: 'The epic the ticket belongs to.',
    example: 'epic:GEN-4',
  },
  parent: {
    aliases: [],
    kind: 'ticket',
    operators: MATCH,
    values: ['none'],
    description: 'The parent of the ticket.',
    example: 'parent:12',
  },
  sprint: {
    aliases: [],
    kind: 'sprint',
    operators: MATCH,
    values: ['active', 'none'],
    description: 'The sprint the ticket is in. `active` is the sprint that is running now.',
    example: 'sprint:active',
  },
  release: {
    aliases: [],
    kind: 'name',
    operators: MATCH,
    values: ['none'],
    description: 'The release the ticket is planned for.',
    example: 'release:v0.2.0',
  },
  points: {
    aliases: [],
    kind: 'number',
    operators: COMPARE,
    values: [],
    description: 'The estimate in points.',
    example: 'points>=3',
  },
  title: {
    aliases: [],
    kind: 'text',
    operators: MATCH,
    values: [],
    description: 'Text anywhere in the title.',
    example: 'title:sign-in',
  },
  text: {
    aliases: [],
    kind: 'text',
    operators: MATCH,
    values: [],
    description: 'Text anywhere in the id, the title or the body. A bare word means the same.',
    example: 'text:"login form"',
  },
  branch: {
    aliases: [],
    kind: 'text',
    operators: MATCH,
    values: [],
    description: 'Text anywhere in the name of the branch.',
    example: 'branch:gen-12',
  },
  pr: {
    aliases: [],
    kind: 'text',
    operators: MATCH,
    values: [],
    description: 'Text anywhere in the pull request reference.',
    example: 'pr:pull/42',
  },
  created: {
    aliases: [],
    kind: 'date',
    operators: COMPARE,
    values: ['today'],
    description: 'When the ticket was created.',
    example: 'created:2026-11-16',
  },
  updated: {
    aliases: [],
    kind: 'date',
    operators: COMPARE,
    values: ['today'],
    description: 'When the ticket last changed.',
    example: 'updated<7d',
  },
  started: {
    aliases: [],
    kind: 'date',
    operators: COMPARE,
    values: ['today'],
    description: 'When work on the ticket began.',
    example: 'started>=2026-11-01',
  },
  completed: {
    aliases: [],
    kind: 'date',
    operators: COMPARE,
    values: ['today'],
    description: 'When the ticket was finished.',
    example: 'completed<1w',
  },
  due: {
    aliases: [],
    kind: 'date',
    operators: COMPARE,
    values: ['today'],
    description: 'The day the ticket is due. A duration counts the time left.',
    example: 'due<2026-12-01',
  },
  is: {
    aliases: [],
    kind: 'flag',
    operators: MATCH,
    values: QUERY_FLAGS,
    description: 'A named condition.',
    example: 'is:ready',
  },
  has: {
    aliases: [],
    kind: 'presence',
    operators: MATCH,
    values: QUERY_PRESENCE,
    description: 'The ticket has this optional part.',
    example: 'has:deps',
  },
  no: {
    aliases: [],
    kind: 'presence',
    operators: MATCH,
    values: QUERY_PRESENCE,
    description: 'The ticket does not have this optional part.',
    example: 'no:assignee',
  },
  sort: {
    aliases: [],
    kind: 'sort',
    operators: MATCH,
    values: QUERY_SORT_KEYS,
    description: 'The order of the result. A leading `-` reverses a key.',
    example: 'sort:-priority,rank',
  },
  limit: {
    aliases: [],
    kind: 'limit',
    operators: MATCH,
    values: [],
    description: 'The largest number of tickets to return.',
    example: 'limit:20',
  },
};

/** Every field of the query language, in the order the reference lists them. */
export const QUERY_FIELDS: readonly QueryFieldInfo[] = (Object.keys(TABLE) as QueryFieldName[]).map(
  (name) => ({ name, ...TABLE[name] }),
);

const BY_SPELLING = new Map<string, QueryFieldInfo>();
for (const info of QUERY_FIELDS) {
  BY_SPELLING.set(info.name, info);
  for (const alias of info.aliases) BY_SPELLING.set(alias, info);
}

/** The field written as `spelling`, by name or alias, whatever the case. */
export function findField(spelling: string): QueryFieldInfo | undefined {
  return BY_SPELLING.get(spelling.toLowerCase());
}

/** The row of the table for a field. */
export function fieldInfo(name: QueryFieldName): QueryFieldInfo {
  return { name, ...TABLE[name] };
}

/** Every spelling the parser accepts for a field: the names and their aliases. */
export function fieldSpellings(): string[] {
  return [...BY_SPELLING.keys()];
}

/** Other words `has:` and `no:` accept, because the matching field is spelled that way. */
export const PRESENCE_ALIASES: ReadonlyMap<string, QueryPresence> = new Map([
  ['label', 'labels'],
  ['depends_on', 'deps'],
  ['needs', 'deps'],
]);
