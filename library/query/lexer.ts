/**
 * Cuts query text into tokens: parentheses, the `-` that negates, and words. A word is a
 * whole term such as `status:todo,in_progress` or a bare piece of text such as `login`. The
 * lexer knows the shape of the language but not its fields; the parser gives words meaning.
 */
import { problem } from './problems.js';
import type { QueryError, QueryOperator } from './types.js';

/** One value as it was written, before its field gives it a meaning. */
export interface RawValue {
  /** The value without its quotes and escapes. Wildcards and escaped asterisks both read `*`. */
  text: string;
  /** The text cut at each wildcard. */
  parts: readonly string[];
  quoted: boolean;
  position: number;
  length: number;
}

/** A term or a piece of bare text. `field` and `operator` are set together or not at all. */
export interface WordToken {
  kind: 'word';
  position: number;
  length: number;
  /** The field name as written. */
  field?: string;
  /** The operator. `!=` is not part of the language; it is kept so the parser can say so. */
  operator?: QueryOperator | '!=';
  /** The values between commas. There is always at least one; it may be empty. */
  values: readonly RawValue[];
}

/** A parenthesis, a negating `-`, or the end of the input. */
export interface MarkToken {
  kind: 'open' | 'close' | 'minus' | 'end';
  position: number;
  length: number;
}

export type Token = WordToken | MarkToken;

export type LexResult = { ok: true; tokens: Token[] } | { ok: false; error: QueryError };

const SPACE = /\s/;
const NAME_START = /[A-Za-z_]/;
const NAME_REST = /[A-Za-z0-9_]/;
const MARKS = new Map<string, MarkToken['kind']>([
  ['(', 'open'],
  [')', 'close'],
  ['-', 'minus'],
]);

/**
 * Splits the input into tokens. The last token is always `end`. The only error found here is
 * a quote that is never closed.
 */
export function lex(input: string): LexResult {
  const tokens: Token[] = [];
  let at = 0;
  while (at < input.length) {
    const ch = input.charAt(at);
    const mark = MARKS.get(ch);
    if (SPACE.test(ch)) {
      at += 1;
    } else if (mark) {
      tokens.push({ kind: mark, position: at, length: 1 });
      at += 1;
    } else {
      const word = lexWord(input, at);
      if (word.kind === 'error') return { ok: false, error: word.error };
      tokens.push(word);
      at += word.length;
    }
  }
  tokens.push({ kind: 'end', position: input.length, length: 0 });
  return { ok: true, tokens };
}

interface Failed {
  kind: 'error';
  error: QueryError;
}

/** The operator that starts at `at`, if there is one. `=` reads as `:`. */
function operatorAt(
  input: string,
  at: number,
): { operator: QueryOperator | '!='; length: number } | undefined {
  const ch = input.charAt(at);
  const equals = input.charAt(at + 1) === '=';
  if (ch === ':' || ch === '=') return { operator: ':', length: 1 };
  if (ch === '<' || ch === '>') {
    return equals ? { operator: `${ch}=`, length: 2 } : { operator: ch, length: 1 };
  }
  if (ch === '!' && equals) return { operator: '!=', length: 2 };
  return undefined;
}

/** Reads one word starting at `start`, which is not a space, a parenthesis or a `-`. */
function lexWord(input: string, start: number): WordToken | Failed {
  const word: WordToken = { kind: 'word', position: start, length: 0, values: [] };
  let at = start;
  if (NAME_START.test(input.charAt(at))) {
    let end = at + 1;
    while (NAME_REST.test(input.charAt(end))) end += 1;
    const found = operatorAt(input, end);
    if (found) {
      word.field = input.slice(start, end);
      word.operator = found.operator;
      at = end + found.length;
    }
  }
  // Bare text ends at any parenthesis. A value after an operator may hold balanced ones.
  const bare = word.operator === undefined;
  const values: RawValue[] = [];
  let depth = 0;
  for (;;) {
    if (input.charAt(at) === '"') {
      const quoted = lexQuoted(input, at);
      if ('kind' in quoted) return quoted;
      values.push(quoted);
      at += quoted.length;
    } else {
      const from = at;
      for (; at < input.length; at += 1) {
        const ch = input.charAt(at);
        if (ch === ',' || SPACE.test(ch)) break;
        if (ch === '(') {
          if (bare) break;
          depth += 1;
        } else if (ch === ')') {
          if (bare || depth === 0) break;
          depth -= 1;
        }
      }
      const text = input.slice(from, at);
      values.push({
        text,
        parts: text.split('*'),
        quoted: false,
        position: from,
        length: at - from,
      });
    }
    if (input.charAt(at) !== ',') break;
    at += 1;
  }
  word.values = values;
  word.length = at - start;
  return word;
}

/**
 * Reads a double-quoted value starting at the opening quote. Inside it `\"`, `\\` and `\*`
 * stand for the character itself, and a plain `*` is a wildcard.
 */
function lexQuoted(input: string, start: number): RawValue | Failed {
  const parts: string[] = [];
  let text = '';
  let part = '';
  let at = start + 1;
  for (;;) {
    if (at >= input.length) {
      // Closing the quote helps only when there is text inside it, and a closing quote
      // straight after a backslash would be read as an escaped quote.
      const unhelpful = text === '' || input.endsWith('\\');
      const fix = unhelpful ? undefined : `${input.slice(start)}"`;
      return {
        kind: 'error',
        error: problem(
          { position: start, length: input.length - start },
          'This quote is never closed. Add a " where the quoted text ends.',
          fix,
        ),
      };
    }
    const ch = input.charAt(at);
    const next = input.charAt(at + 1);
    if (ch === '"') break;
    if (ch === '\\' && (next === '"' || next === '\\' || next === '*')) {
      text += next;
      part += next;
      at += 2;
    } else {
      text += ch;
      if (ch === '*') {
        parts.push(part);
        part = '';
      } else {
        part += ch;
      }
      at += 1;
    }
  }
  parts.push(part);
  return { text, parts, quoted: true, position: start, length: at + 1 - start };
}
