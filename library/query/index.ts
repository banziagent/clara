/**
 * The query language (D3): one small language for finding tickets, used by the list command,
 * the MCP tools, the filter bar, saved views, routing rules and automations.
 * `docs/QUERY.md` is the reference.
 *
 *   const parsed = parseQuery('status:todo is:ready sort:-priority limit:20');
 *   if (parsed.ok) runQuery(parsed.query, tickets, context);
 */
export { compileQuery } from './evaluate.js';
export { QUERY_FIELDS } from './fields.js';
export { formatQuery } from './format.js';
export { mustParseQuery, parseQuery } from './parser.js';
export { runQuery } from './run.js';
export { sortTickets } from './sort.js';
export {
  MAX_QUERY_DEPTH,
  MAX_QUERY_LENGTH,
  type ParseResult,
  QUERY_FLAGS,
  QUERY_OPERATORS,
  QUERY_PRESENCE,
  QUERY_SORT_KEYS,
  type Query,
  type QueryAnd,
  type QueryContext,
  type QueryError,
  type QueryFieldInfo,
  type QueryFieldKind,
  type QueryFieldName,
  type QueryFlag,
  type QueryKeyword,
  type QueryNode,
  type QueryNot,
  type QueryOperator,
  type QueryOr,
  type QueryPresence,
  type QuerySpan,
  type QueryTerm,
  type QueryTermField,
  type QueryValue,
  type SortKey,
  type SortKeyName,
} from './types.js';
