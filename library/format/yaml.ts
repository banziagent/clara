/**
 * Front matter, written and read (DECISIONS D-007).
 *
 * Writing is Clara's own code, so the bytes on disk never depend on a library version: the
 * format is a contract checked by golden files. Reading uses the `yaml` package, because
 * people write arbitrary YAML by hand. In between sits a fast path that understands exactly
 * what the writer produces and steps aside for anything else; a property test holds it equal
 * to `yaml` on everything it accepts. The fast path is what lets 10,000 tickets load quickly.
 */
import { parse as parseYamlDocument } from 'yaml';
import { fail } from '../errors.js';
import { PROTOTYPE_KEYS } from '../model/values.js';

export type Scalar = string | number | boolean | null;

const RESERVED = /^(?:null|true|false|yes|no|on|off|y|n|nan|inf)$/i;
/** Anything a YAML 1.1 or 1.2 reader could take for a number, a time or a version. */
const NUMBERISH = /^[0-9][0-9a-fA-F_.,:xXoO+-]*$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Starts with a letter, digit or underscore; continues with characters that mean nothing to YAML. */
const PLAIN_BLOCK = /^[\p{L}\p{N}_][\p{L}\p{N}_ ./@+:()'!?=~*%$^&;<>,-]*$/u;
const PLAIN_FLOW = /^[\p{L}\p{N}_][\p{L}\p{N}_ ./@+()'!?=~*%$^&;<>-]*$/u;
const SIMPLE_KEY = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const SIMPLE_NUMBER = /^(?:0|-?[1-9][0-9]{0,14})(?:\.[0-9]{1,15})?$/;
const MAX_PLAIN = 240;

/**
 * True when the text can be written without quotes and every YAML reader will read it back
 * as the same string. The test is deliberately narrow: when in doubt, quote. `flow` is for
 * items inside `[...]`, where commas and colons also have meaning.
 */
export function isPlainSafe(text: string, flow = false): boolean {
  if (text.length === 0 || text.length > MAX_PLAIN) return false;
  if (!(flow ? PLAIN_FLOW : PLAIN_BLOCK).test(text)) return false;
  if (text.endsWith(' ') || text.endsWith(':') || text.includes(': ')) return false;
  if (RESERVED.test(text)) return false;
  if (NUMBERISH.test(text) && !CALENDAR_DATE.test(text)) return false;
  return true;
}

/** A double-quoted string that is valid JSON and valid YAML at once. */
function quote(text: string): string {
  return JSON.stringify(text).replace(
    /[\u007f-\u009f\u2028\u2029\ufeff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

function writeNumber(value: number): string {
  if (Number.isNaN(value)) return '.nan';
  if (value === Number.POSITIVE_INFINITY) return '.inf';
  if (value === Number.NEGATIVE_INFINITY) return '-.inf';
  return Object.is(value, -0) ? '0' : String(value);
}

export function writeScalar(value: Scalar, flow = false): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return writeNumber(value);
  return isPlainSafe(value, flow) ? value : quote(value);
}

function isScalar(value: unknown): value is Scalar {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

function isScalarList(value: unknown): value is Scalar[] {
  return Array.isArray(value) && value.every(isScalar);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function writeFlowList(items: readonly Scalar[]): string {
  return `[${items.map((item) => writeScalar(item, true)).join(', ')}]`;
}

/** Any value as one line of JSON, which YAML also accepts. Used for shapes Clara does not know. */
function writeJsonFlow(value: unknown): string {
  if (isScalar(value)) return typeof value === 'string' ? quote(value) : writeScalar(value);
  if (Array.isArray(value)) return `[${value.map(writeJsonFlow).join(', ')}]`;
  if (isRecord(value)) {
    const fields = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .map((key) => `${quote(key)}: ${writeJsonFlow(value[key])}`);
    return `{${fields.join(', ')}}`;
  }
  return 'null';
}

function writeKey(key: string): string {
  return SIMPLE_KEY.test(key) && !RESERVED.test(key) ? key : quote(key);
}

/** A map whose values are all scalars or lists of scalars can be written as an indented block. */
function isShallowMap(value: unknown): value is Record<string, Scalar | Scalar[]> {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length > 0 &&
    keys.every(
      (key) =>
        SIMPLE_KEY.test(key) &&
        !RESERVED.test(key) &&
        (isScalar(value[key]) || isScalarList(value[key])),
    )
  );
}

function writeInline(value: Scalar | Scalar[]): string {
  return Array.isArray(value) ? writeFlowList(value) : writeScalar(value);
}

/**
 * Writes the lines of a front matter block, without the `---` fences. Entries are written
 * in the order given; an entry whose value is `undefined` is left out.
 */
export function writeYamlMap(entries: readonly (readonly [string, unknown])[]): string {
  let out = '';
  for (const [key, value] of entries) {
    if (value === undefined) continue;
    const name = writeKey(key);
    if (isScalar(value) || isScalarList(value)) {
      out += `${name}: ${writeInline(value)}\n`;
    } else if (isShallowMap(value)) {
      out += `${name}:\n`;
      for (const inner of Object.keys(value)) {
        out += `  ${inner}: ${writeInline(value[inner] as Scalar | Scalar[])}\n`;
      }
    } else {
      out += `${name}: ${writeJsonFlow(value)}\n`;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// The fast path
// ---------------------------------------------------------------------------------------

/** Returned by the helpers below when the text is outside the subset the fast path knows. */
const BAIL = Symbol('bail');
type Bail = typeof BAIL;

function readToken(token: string, flow: boolean): Scalar | Bail {
  if (token === 'null') return null;
  if (token === 'true') return true;
  if (token === 'false') return false;
  if (SIMPLE_NUMBER.test(token)) return Number(token);
  return isPlainSafe(token, flow) ? token : BAIL;
}

function readQuoted(text: string): string | Bail {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'string' ? value : BAIL;
  } catch {
    return BAIL;
  }
}

/** The index just past the closing quote of the string that starts at `start`, or -1. */
function endOfQuoted(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    const char = text.charCodeAt(i);
    if (char === 92) i += 1;
    else if (char === 34) return i + 1;
  }
  return -1;
}

function readFlowList(text: string): Scalar[] | Bail {
  const items: Scalar[] = [];
  const end = text.length - 1;
  let i = 1;
  if (text.slice(1, end).trim() === '') return text.length === 2 ? items : BAIL;
  while (i < end) {
    if (text.charCodeAt(i) === 32) {
      i += 1;
      continue;
    }
    let item: Scalar | Bail;
    if (text.charCodeAt(i) === 34) {
      const close = endOfQuoted(text, i);
      if (close === -1 || close > end) return BAIL;
      item = readQuoted(text.slice(i, close));
      i = close;
    } else {
      let stop = text.indexOf(',', i);
      if (stop === -1 || stop > end) stop = end;
      const token = text.slice(i, stop);
      if (token !== token.trimEnd()) return BAIL;
      item = readToken(token, true);
      i = stop;
    }
    if (item === BAIL) return BAIL;
    items.push(item);
    if (i === end) return items;
    if (text.charCodeAt(i) !== 44 || text.charCodeAt(i + 1) !== 32) return BAIL;
    i += 2;
    if (i >= end) return BAIL;
  }
  return BAIL;
}

function readValue(text: string): Scalar | Scalar[] | Bail {
  const first = text.charCodeAt(0);
  if (first === 91) return text.endsWith(']') ? readFlowList(text) : BAIL;
  if (first === 34) return readQuoted(text);
  return readToken(text, false);
}

const TOP_LINE = /^([A-Za-z_][A-Za-z0-9_-]*):(?: (.*))?$/;
const INNER_LINE = /^ {2}([A-Za-z_][A-Za-z0-9_-]*): (.+)$/;

/**
 * Parses the subset of YAML that `writeYamlMap` produces. Returns `undefined` for anything
 * else, including text it merely suspects of being something else, so the caller can hand
 * the text to a full parser.
 */
export function fastParseYamlMap(text: string): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  let i = 0;
  while (i < lines.length) {
    const match = TOP_LINE.exec(lines[i] as string);
    if (!match) return undefined;
    const key = match[1] as string;
    if (PROTOTYPE_KEYS.has(key) || RESERVED.test(key) || Object.hasOwn(out, key)) return undefined;
    const rest = match[2];
    i += 1;
    if (rest !== undefined && rest !== '') {
      const value = readValue(rest);
      if (value === BAIL) return undefined;
      out[key] = value;
      continue;
    }
    if (rest === '') return undefined;
    // `key:` on its own line: an indented block of fields, or nothing at all (null).
    const inner: Record<string, unknown> = {};
    let count = 0;
    while (i < lines.length && (lines[i] as string).startsWith(' ')) {
      const field = INNER_LINE.exec(lines[i] as string);
      if (!field) return undefined;
      const name = field[1] as string;
      if (PROTOTYPE_KEYS.has(name) || RESERVED.test(name) || Object.hasOwn(inner, name)) {
        return undefined;
      }
      const value = readValue(field[2] as string);
      if (value === BAIL) return undefined;
      inner[name] = value;
      count += 1;
      i += 1;
    }
    out[key] = count > 0 ? inner : null;
  }
  return out;
}

/** The first key, at any depth, that could reach an object's prototype. */
function findForbiddenKey(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findForbiddenKey(item);
      if (found !== undefined) return found;
    }
  } else if (isRecord(value)) {
    for (const key of Object.keys(value)) {
      if (PROTOTYPE_KEYS.has(key)) return key;
      const found = findForbiddenKey(value[key]);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * Reads a front matter block into a plain object. Throws `PARSE_ERROR` when the text is not
 * YAML, is not a map, or uses a key that could reach an object's prototype.
 */
export function parseYamlMap(text: string): Record<string, unknown> {
  const fast = fastParseYamlMap(text);
  if (fast) return fast;
  let value: unknown;
  try {
    value = parseYamlDocument(text, { maxAliasCount: 50, prettyErrors: true });
  } catch (error) {
    // The parser's first line ends with a colon that introduces a code frame we leave out.
    const reason = String((error as Error).message)
      .split('\n')[0]
      ?.replace(/:\s*$/, '.');
    throw fail(
      'PARSE_ERROR',
      `The front matter is not valid YAML: ${reason}`,
      'Fix the lines between the two --- markers. Each one is "key: value".',
    );
  }
  if (value === null || value === undefined) return {};
  if (!isRecord(value)) {
    throw fail(
      'PARSE_ERROR',
      'The front matter is not a list of "key: value" lines.',
      'Write one field per line between the two --- markers, such as "title: Add sign-in".',
    );
  }
  const forbidden = findForbiddenKey(value);
  if (forbidden !== undefined) {
    throw fail(
      'PARSE_ERROR',
      `The front matter uses the key "${forbidden}", which is not allowed.`,
      'Rename that key.',
    );
  }
  return value;
}
