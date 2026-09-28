/**
 * Writes a query back as text in one canonical form: field names in full, `:` for `=`,
 * `-` for `not`, a space for `and`, ids and dates in their standard spelling, quotes only
 * where they are needed, then `sort:` and `limit:` at the end.
 */
import { fieldInfo } from './fields.js';
import type { Query, QueryNode, QueryTermField, QueryValue } from './types.js';

/** Which kinds of node need parentheses where they stand: none, an `or`, or any group. */
type Wrap = 'none' | 'or' | 'both';

/** Characters that end an unquoted value or mean something inside one. */
const NEEDS_QUOTES = /[\s,()"\\*]/;
const ESCAPED = /[\\"*]/g;

function formatValue(field: QueryTermField, value: QueryValue): string {
  if (value.kind !== 'pattern') return value.text;
  // Text that reads as one of the field's own words (`me`, `none`) is quoted to stay text.
  const special =
    value.parts.length === 1 && fieldInfo(field).values.includes(value.text.toLowerCase());
  if (!special && !value.parts.some((part) => NEEDS_QUOTES.test(part))) {
    return value.parts.join('*');
  }
  // Each `*` between parts is a wildcard. One inside a part is a plain character.
  return `"${value.parts.map((part) => part.replace(ESCAPED, '\\$&')).join('*')}"`;
}

function formatNode(node: QueryNode, wrap: Wrap): string {
  switch (node.kind) {
    case 'term': {
      const values = node.values.map((value) => formatValue(node.field, value));
      return `${node.field}${node.operator}${values.join(',')}`;
    }
    case 'not':
      return `-${formatNode(node.child, 'both')}`;
    case 'and': {
      const text = node.children.map((child) => formatNode(child, 'or')).join(' ');
      return wrap === 'both' ? `(${text})` : text;
    }
    case 'or': {
      const text = node.children.map((child) => formatNode(child, 'none')).join(' or ');
      return wrap === 'none' ? text : `(${text})`;
    }
  }
}

/**
 * The canonical text of a query. Parsing the result gives a query that matches the same
 * tickets in the same order, so it is safe to store, compare and show. Two queries that
 * differ only in spelling (`labels=x` and `label:x`, `not a` and `-a`) format the same.
 *
 * The result can be longer than the source, because a bare word is written as `text:word`.
 * A query close to the length limit can therefore format to text that is over it.
 */
export function formatQuery(query: Query): string {
  const words: string[] = [];
  const shaped = query.sort.length > 0 || query.limit !== undefined;
  // `sort:` and `limit:` cannot stand beside an `or`, so the alternatives get parentheses.
  if (query.filter) words.push(formatNode(query.filter, shaped ? 'or' : 'none'));
  if (query.sort.length > 0) {
    const keys = query.sort.map((key) => (key.descending ? `-${key.key}` : key.key));
    words.push(`sort:${keys.join(',')}`);
  }
  if (query.limit !== undefined) words.push(`limit:${query.limit}`);
  return words.join(' ');
}
