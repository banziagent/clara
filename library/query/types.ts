/**
 * The shapes of the query language: what the parser returns, what the evaluator needs, and
 * the tree in between. The tree keeps where each term sits in the source text, so an editor
 * can draw terms as chips and underline a mistake.
 */
import type { Ticket } from '../model/types.js';

/** How a term compares its field with its values. `=` in the source is read as `:`. */
export const QUERY_OPERATORS = [':', '<', '<=', '>', '>='] as const;
export type QueryOperator = (typeof QUERY_OPERATORS)[number];

/** What `is:` can test. */
export const QUERY_FLAGS = [
  'ready',
  'blocked',
  'stale',
  'mine',
  'open',
  'done',
  'overdue',
  'unassigned',
  'epic',
  'raw',
] as const;
export type QueryFlag = (typeof QUERY_FLAGS)[number];

/** The optional parts of a ticket that `has:` and `no:` can test. */
export const QUERY_PRESENCE = [
  'assignee',
  'points',
  'labels',
  'epic',
  'parent',
  'sprint',
  'release',
  'deps',
  'due',
  'branch',
  'pr',
  'links',
] as const;
export type QueryPresence = (typeof QUERY_PRESENCE)[number];

/** What `sort:` can order by. */
export const QUERY_SORT_KEYS = [
  'priority',
  'rank',
  'created',
  'updated',
  'started',
  'completed',
  'due',
  'points',
  'id',
  'title',
  'status',
  'type',
  'assignee',
  'sprint',
] as const;
export type SortKeyName = (typeof QUERY_SORT_KEYS)[number];

/** One key of a `sort:` list. `descending` is set by a leading `-`. */
export interface SortKey {
  key: SortKeyName;
  descending: boolean;
}

/** Every field name the language knows, in its canonical spelling. */
export type QueryFieldName =
  | 'status'
  | 'type'
  | 'priority'
  | 'assignee'
  | 'label'
  | 'depends_on'
  | 'id'
  | 'epic'
  | 'parent'
  | 'sprint'
  | 'release'
  | 'points'
  | 'title'
  | 'text'
  | 'branch'
  | 'pr'
  | 'created'
  | 'updated'
  | 'started'
  | 'completed'
  | 'due'
  | 'is'
  | 'has'
  | 'no'
  | 'sort'
  | 'limit';

/** The fields that filter tickets. `sort` and `limit` shape the result instead. */
export type QueryTermField = Exclude<QueryFieldName, 'sort' | 'limit'>;

/** What sort of value a field takes. An editor can pick an input for each kind. */
export type QueryFieldKind =
  | 'enum'
  | 'person'
  | 'list'
  | 'ticket'
  | 'sprint'
  | 'name'
  | 'number'
  | 'text'
  | 'date'
  | 'flag'
  | 'presence'
  | 'sort'
  | 'limit';

/** One row of the field reference. The parser, the docs and autocomplete all read this. */
export interface QueryFieldInfo {
  name: QueryFieldName;
  /** Other spellings that mean the same field. */
  aliases: readonly string[];
  kind: QueryFieldKind;
  /** The operators the field accepts. `=` is always accepted where `:` is. */
  operators: readonly QueryOperator[];
  /** The fixed words the field accepts. Empty when it takes free text, ids or numbers only. */
  values: readonly string[];
  /** One line saying what the field matches. */
  description: string;
  /** A term that uses the field. */
  example: string;
}

/** A word with a meaning of its own: `assignee:me`, `sprint:active`, `epic:none`, `due:today`. */
export type QueryKeyword = 'me' | 'none' | 'active' | 'today';

/**
 * One value of a term, already read. `text` is the value as the canonical query writes it,
 * before any quoting.
 */
export type QueryValue =
  /** One of a fixed list: a status, a type or a priority. */
  | { kind: 'word'; text: string }
  | { kind: 'flag'; text: QueryFlag }
  | { kind: 'presence'; text: QueryPresence }
  | { kind: 'keyword'; text: QueryKeyword }
  /** Free text, cut at each `*` wildcard. One part means there is no wildcard. */
  | { kind: 'pattern'; text: string; parts: readonly string[] }
  /** A ticket id. `key` is absent when only the number was written. */
  | { kind: 'ticket'; text: string; number: number; key?: string }
  /** A sprint id such as `S2`. */
  | { kind: 'sprint'; text: string }
  | { kind: 'number'; text: string; value: number }
  /** A day or a moment, as the half-open range `[start, end)` in milliseconds since 1970 UTC. */
  | { kind: 'date'; text: string; start: number; end: number }
  /** A length of time such as `7d`. */
  | { kind: 'duration'; text: string; ms: number };

/** Where a node sits in the source: 0-based, counted in UTF-16 units. */
export interface QuerySpan {
  position: number;
  length: number;
}

/** One test on one field. Several values mean "any of". */
export interface QueryTerm extends QuerySpan {
  kind: 'term';
  field: QueryTermField;
  operator: QueryOperator;
  values: readonly QueryValue[];
}

/** Every child must match. */
export interface QueryAnd extends QuerySpan {
  kind: 'and';
  children: readonly QueryNode[];
}

/** At least one child must match. */
export interface QueryOr extends QuerySpan {
  kind: 'or';
  children: readonly QueryNode[];
}

/** The child must not match. */
export interface QueryNot extends QuerySpan {
  kind: 'not';
  child: QueryNode;
}

export type QueryNode = QueryAnd | QueryOr | QueryNot | QueryTerm;

/** A parsed query. Build one with `parseQuery`. */
export interface Query {
  /** The text that was parsed. */
  readonly source: string;
  /** The filter, or null when every ticket matches. */
  readonly filter: QueryNode | null;
  /** The `sort:` keys in order. Empty means the default order. */
  readonly sort: readonly SortKey[];
  /** The `limit:`, when one was given. */
  readonly limit?: number;
}

/** What is wrong with a query, and where. */
export interface QueryError {
  /** What is wrong, in plain words. */
  message: string;
  /** Start of the faulty text: 0-based, counted in UTF-16 units. */
  position: number;
  /** Length of the faulty text. */
  length: number;
  /** Text to put in place of the faulty text, when the parser can tell. */
  suggestion?: string;
}

export type ParseResult = { ok: true; query: Query } | { ok: false; error: QueryError };

/** What the evaluator needs to know about the moment and the asker. */
export interface QueryContext {
  now: Date;
  /** Who is asking, such as `ada` or `agent:claude`. Without it `assignee:me` and `is:mine` match nothing. */
  me?: string;
  /** Id of the active sprint, if there is one. */
  activeSprint?: string;
  /**
   * The project key, such as `GEN`. No rule of the language reads it today: an id written as
   * a bare number is compared by number, and a full id is compared as text.
   */
  key: string;
  isReady(ticket: Ticket): boolean;
  isStale(ticket: Ticket): boolean;
}

/** The longest query the parser reads, in UTF-16 units. */
export const MAX_QUERY_LENGTH = 2000;

/** The deepest nesting of parentheses the parser reads. */
export const MAX_QUERY_DEPTH = 50;
