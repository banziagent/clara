/**
 * Gives one word of the query its meaning: a term of the filter, a `sort:` or a `limit:`.
 * This is where a word is checked against the table of fields.
 */
import { closest } from '../errors.js';
import { fieldInfo, fieldSpellings, findField, QUERY_FIELDS } from './fields.js';
import type { RawValue, WordToken } from './lexer.js';
import { isProblem, problem, shown } from './problems.js';
import type { QueryError, QueryTerm, QueryTermField, QueryValue, SortKey } from './types.js';
import { readLimit, readSortKey, VALUE_READERS } from './values.js';

/** A word that shapes the whole result instead of filtering it. */
export type Modifier = { kind: 'sort'; keys: SortKey[] } | { kind: 'limit'; value: number };

const TEXT = fieldInfo('text');

/**
 * Reads the word `token` of `input`. Returns the first thing wrong with it, if anything is.
 */
export function readWord(input: string, token: WordToken): QueryTerm | Modifier | QueryError {
  const first = token.values[0] as RawValue;
  /** The field and operator as written; empty for bare text. */
  const head = input.slice(token.position, first.position);
  /** The values as written. */
  const rest = input.slice(first.position, token.position + token.length);
  const valueSpan = { position: first.position, length: rest.length };

  const info = token.field === undefined ? TEXT : findField(token.field);
  if (!info) {
    const written = token.field as string;
    const names = QUERY_FIELDS.map((field) => field.name).join(', ');
    return problem(
      { position: token.position, length: written.length },
      `Unknown field ${shown(written)}. The fields are: ${names}. To search for the text itself, put it in quotes.`,
      closest(written, fieldSpellings()),
    );
  }
  const operator = token.operator ?? ':';
  const filled = token.values.filter((value) => value.text !== '');
  if (operator === '!=') {
    return problem(
      token,
      `There is no "!=". To leave tickets out, put "-" in front of the term, as in -${info.example}.`,
      filled.length === token.values.length ? `-${info.name}:${rest}` : undefined,
    );
  }

  if (filled.length === 0) {
    return problem(
      token,
      head === ''
        ? 'There is no text to search for here. Put some text in, or remove it.'
        : `${shown(head)} needs a value, as in ${info.example}.`,
    );
  }
  if (filled.length < token.values.length) {
    const kept = filled.map((value) => input.slice(value.position, value.position + value.length));
    return problem(
      token,
      'A comma separates alternatives, and one of them is empty here.',
      head + kept.join(','),
    );
  }
  if (!info.operators.includes(operator)) {
    return problem(
      token,
      `${info.name} cannot be compared with "${operator}". Write it with ":", as in ${info.example}.`,
      `${info.name}:${rest}`,
    );
  }
  if (operator !== ':' && token.values.length > 1) {
    return problem(
      valueSpan,
      `"${operator}" compares with one value, and this is a list. Keep one value, or write one term for each.`,
    );
  }

  if (info.kind === 'sort') {
    const keys: SortKey[] = [];
    for (const raw of token.values) {
      const key = readSortKey(raw);
      if (isProblem(key)) return key;
      keys.push(key);
    }
    return { kind: 'sort', keys };
  }
  if (info.kind === 'limit') {
    const value = readLimit(token.values.map((raw) => raw.text).join(','));
    if (value === undefined) {
      return problem(
        valueSpan,
        `${shown(rest)} is not a limit. Write a whole number above zero, as in limit:20.`,
      );
    }
    return { kind: 'limit', value };
  }

  const read = VALUE_READERS[info.kind];
  const values: QueryValue[] = [];
  for (const raw of token.values) {
    const value = read(info, raw);
    if (isProblem(value)) return value;
    values.push(value);
  }
  if (operator === ':' && values.some((value) => value.kind === 'duration')) {
    const meaning =
      info.name === 'due'
        ? 'due<7d is due within 7 days, and due>7d is due later than that'
        : `${info.name}<7d is within the last 7 days, and ${info.name}>7d is longer ago than that`;
    return problem(
      token,
      `A duration needs "<" or ">" in front of it: ${meaning}.`,
      values.length === 1 ? `${info.name}<${rest}` : undefined,
    );
  }
  return {
    kind: 'term',
    // `sort` and `limit` were handled above, so the name is one of the filtering fields.
    field: info.name as QueryTermField,
    operator,
    values,
    position: token.position,
    length: token.length,
  };
}
