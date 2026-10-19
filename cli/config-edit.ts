/**
 * Edits to files Clara shares with their owners: a coding agent's settings and its
 * instructions. Each edit changes only what is Clara's, one entry of a JSON file or the lines
 * between Clara's two markers, and leaves every other byte as it was: other entries,
 * comments, trailing commas, indentation, line endings. Each is a pure function from the
 * file's text to the new text, or to the reason it will not touch the file, so `clara setup`
 * can plan every change before it writes any, and the tests need no disk.
 */

/** The new text of a file, or why Clara leaves the file alone. */
export type Edit = { ok: true; content: string; changed: boolean } | { ok: false; why: string };

// ------------------------------------------------------------------------------------------
// JSON, with the comments and trailing commas that agents' settings files allow
// ------------------------------------------------------------------------------------------

/** A value in a JSON text, with where it starts and ends. */
export type JsonNode =
  | { kind: 'object'; start: number; end: number; members: JsonMember[] }
  | { kind: 'array'; start: number; end: number; items: JsonNode[] }
  | { kind: 'scalar'; start: number; end: number; value: unknown };

export interface JsonMember {
  key: string;
  keyStart: number;
  value: JsonNode;
}

export class JsonSyntaxError extends Error {
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(message);
  }
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const LITERALS: [string, unknown][] = [
  ['true', true],
  ['false', false],
  ['null', null],
];

/** The index of the next character that is not white space or inside a comment. */
function skipBlank(text: string, from: number): number {
  let i = from;
  for (;;) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '﻿') i += 1;
    else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close < 0) throw new JsonSyntaxError('a comment is never closed', i);
      i = close + 2;
    } else return i;
  }
}

function lineOf(text: string, at: number): number {
  let line = 1;
  for (let i = 0; i < at && i < text.length; i += 1) if (text[i] === '\n') line += 1;
  return line;
}

/**
 * Parses JSON as editors and agents write it: with `//` and `/* *\/` comments and trailing
 * commas. Throws a JsonSyntaxError that names the line.
 */
export function parseJsonc(text: string): JsonNode {
  let i = 0;
  const error = (what: string) => new JsonSyntaxError(`${what} on line ${lineOf(text, i)}`, i);

  const string = (): JsonNode & { kind: 'scalar' } => {
    const start = i;
    i += 1;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\n') throw error('a string runs past the end of its line');
      i += text[i] === '\\' ? 2 : 1;
    }
    if (i >= text.length) throw error('a string is never closed');
    i += 1;
    try {
      return { kind: 'scalar', start, end: i, value: JSON.parse(text.slice(start, i)) };
    } catch {
      i = start;
      throw error('a string has a character JSON does not allow');
    }
  };

  const value = (): JsonNode => {
    i = skipBlank(text, i);
    const c = text[i];
    if (c === '{') return object();
    if (c === '[') return array();
    if (c === '"') return string();
    const start = i;
    for (const [word, literal] of LITERALS) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return { kind: 'scalar', start, end: i, value: literal };
      }
    }
    NUMBER.lastIndex = i;
    const number = NUMBER.exec(text);
    if (number !== null) {
      i += number[0].length;
      return { kind: 'scalar', start, end: i, value: Number(number[0]) };
    }
    throw error(c === undefined ? 'the text ends where a value should be' : `${c} is unexpected`);
  };

  const object = (): JsonNode => {
    const start = i;
    i += 1;
    const members: JsonMember[] = [];
    for (;;) {
      i = skipBlank(text, i);
      if (text[i] === '}') break;
      if (text[i] !== '"') throw error('a key in double quotes is missing');
      const key = string();
      i = skipBlank(text, i);
      if (text[i] !== ':') throw error('a colon after a key is missing');
      i += 1;
      members.push({ key: key.value as string, keyStart: key.start, value: value() });
      i = skipBlank(text, i);
      if (text[i] === ',') i += 1;
      else if (text[i] !== '}') throw error('a comma or a closing brace is missing');
    }
    i += 1;
    return { kind: 'object', start, end: i, members };
  };

  const array = (): JsonNode => {
    const start = i;
    i += 1;
    const items: JsonNode[] = [];
    for (;;) {
      i = skipBlank(text, i);
      if (text[i] === ']') break;
      items.push(value());
      i = skipBlank(text, i);
      if (text[i] === ',') i += 1;
      else if (text[i] !== ']') throw error('a comma or a closing bracket is missing');
    }
    i += 1;
    return { kind: 'array', start, end: i, items };
  };

  const root = value();
  i = skipBlank(text, i);
  if (i < text.length) throw error('there is more after the end of the value');
  return root;
}

/** What a node holds. A key written twice holds its last value, as JSON.parse reads it. */
export function jsonValue(node: JsonNode): unknown {
  if (node.kind === 'scalar') return node.value;
  if (node.kind === 'array') return node.items.map(jsonValue);
  const out: Record<string, unknown> = {};
  for (const { key, value } of node.members) {
    // Defined, not assigned, so a key named __proto__ is a key like any other.
    Object.defineProperty(out, key, {
      value: jsonValue(value),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

/** Whether two JSON values are the same, whatever the order of their keys. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => sameJson(item, b[index]));
  }
  const left = Object.keys(a);
  const right = b as Record<string, unknown>;
  return (
    left.length === Object.keys(right).length &&
    left.every((key) => Object.hasOwn(right, key) && sameJson((a as never)[key], right[key]))
  );
}

/** The white space that starts the line `at` is on, or null when something else comes before `at` on it. */
function leadingSpace(text: string, at: number): string | null {
  const start = text.lastIndexOf('\n', at - 1) + 1;
  const before = text.slice(start, at);
  return /^[ \t]*$/.test(before) ? before : null;
}

/** The white space at the start of the line `at` is on. */
function lineIndent(text: string, at: number): string {
  const start = text.lastIndexOf('\n', at - 1) + 1;
  return /^[ \t]*/.exec(text.slice(start))?.[0] ?? '';
}

/** One step of indentation in the file: what its first key is indented by, or two spaces. */
function indentStep(text: string, root: JsonNode): string {
  if (root.kind !== 'object' || root.members.length === 0) return '  ';
  const first = root.members[0] as JsonMember;
  const own = leadingSpace(text, first.keyStart);
  if (own === null) return ''; // A file written on one line stays on one line.
  const step = own.slice(lineIndent(text, root.start).length);
  return step === '' ? '  ' : step;
}

/** A value as the file writes it: indented by `step` under `indent`, or on one line when indent is null. */
function serialise(value: unknown, indent: string | null, step: string, eol: string): string {
  if (indent === null || step === '') return JSON.stringify(value);
  return JSON.stringify(value, null, step).split('\n').join(`${eol}${indent}`);
}

function nest(path: readonly string[], value: unknown): unknown {
  return path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value);
}

/** Adds `key: value` as the last member of `object`, after any comment or trailing comma. */
function addMember(
  text: string,
  object: JsonNode & { kind: 'object' },
  key: string,
  value: unknown,
  step: string,
  eol: string,
): string {
  const close = object.end - 1;
  // The end of the last thing before the brace: a member, a trailing comma or a comment.
  let tail = close;
  while (tail > object.start + 1 && /\s/.test(text[tail - 1] ?? '')) tail -= 1;
  const outer = lineIndent(text, object.start);
  const last = object.members.at(-1);
  if (last === undefined) {
    // On one line, straight after the brace: anything later may be a comment to the line's end.
    if (step === '') {
      const at = object.start + 1;
      return `${text.slice(0, at)}"${escapeKey(key)}": ${JSON.stringify(value)}${text.slice(at)}`;
    }
    const inner = outer + step;
    const entry = `${JSON.stringify(key)}: ${serialise(value, inner, step, eol)}`;
    return `${text.slice(0, tail)}${eol}${inner}${entry}${eol}${outer}${text.slice(close)}`;
  }
  const own = leadingSpace(text, (object.members[0] as JsonMember).keyStart);
  if (own === null || step === '') {
    // On one line, straight after the last value, for the same reason. A trailing comma or a
    // comment that followed it now follows the new member.
    const at = last.value.end;
    return `${text.slice(0, at)}, ${JSON.stringify(key)}: ${JSON.stringify(value)}${text.slice(at)}`;
  }
  const comma = text[skipBlank(text, last.value.end)] === ',' ? '' : ',';
  const head = `${text.slice(0, last.value.end)}${comma}${text.slice(last.value.end, tail)}`;
  const entry = `${JSON.stringify(key)}: ${serialise(value, own, step, eol)}`;
  return `${head}${eol}${own}${entry}${text.slice(tail)}`;
}

function escapeKey(key: string): string {
  return JSON.stringify(key).slice(1, -1);
}

/** Where a key path is, for a person: `mcp.servers`, or the file itself. */
function named(path: readonly string[]): string {
  return path.length === 0 ? 'the file' : `"${path.join('.')}"`;
}

/**
 * An edit, once the text it made has been read again and holds `value` at `path`. A file laid
 * out in a way the edit did not foresee is refused, never written with the entry lost.
 */
function readsBack(content: string, path: readonly string[], value: unknown): Edit {
  let found: unknown;
  try {
    found = readJson(content, path);
  } catch (error) {
    if (!(error instanceof JsonSyntaxError)) throw error;
  }
  if (found === undefined || !sameJson(found, value)) {
    return { ok: false, why: "Clara's entry would not read back from it as written" };
  }
  return { ok: true, changed: true, content };
}

/**
 * Sets the value at `path` in a JSON text, creating the objects on the way, and changes no
 * other byte. A value already equal, whatever its keys' order, is left as it is; so is any
 * value at all when `onlyIfMissing`. No text, or only white space, is an empty object.
 */
export function setJson(
  text: string | undefined,
  path: readonly string[],
  value: unknown,
  onlyIfMissing = false,
): Edit {
  if (path.length === 0) throw new Error('setJson needs a key.');
  if (text === undefined || text.replace(/^﻿/, '').trim() === '') {
    return { ok: true, changed: true, content: `${JSON.stringify(nest(path, value), null, 2)}\n` };
  }
  let root: JsonNode;
  try {
    root = parseJsonc(text);
  } catch (error) {
    if (error instanceof JsonSyntaxError)
      return { ok: false, why: `it is not valid JSON: ${error.message}` };
    throw error;
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const step = indentStep(text, root);
  let node = root;
  for (const [depth, key] of path.entries()) {
    if (node.kind !== 'object')
      return { ok: false, why: `${named(path.slice(0, depth))} is not an object` };
    const member = node.members.findLast((candidate) => candidate.key === key);
    if (member === undefined) {
      const content = addMember(text, node, key, nest(path.slice(depth + 1), value), step, eol);
      return readsBack(content, path, value);
    }
    if (depth === path.length - 1) {
      if (onlyIfMissing || sameJson(jsonValue(member.value), value)) {
        return { ok: true, changed: false, content: text };
      }
      const written = serialise(value, leadingSpace(text, member.keyStart), step, eol);
      const content = text.slice(0, member.value.start) + written + text.slice(member.value.end);
      return readsBack(content, path, value);
    }
    node = member.value;
  }
  throw new Error('unreachable');
}

/**
 * Makes the object at `path` hold `fields`, one field at a time, so the other fields a person
 * added there, such as `env`, stay. A field named in `keep` is set only when it is missing:
 * a person may have narrowed it on purpose.
 */
export function setFields(
  text: string | undefined,
  path: readonly string[],
  fields: Readonly<Record<string, unknown>>,
  keep: readonly string[] = [],
): Edit {
  let current: unknown;
  try {
    current = readJson(text, path);
  } catch (error) {
    if (error instanceof JsonSyntaxError)
      return { ok: false, why: `it is not valid JSON: ${error.message}` };
    throw error;
  }
  if (current === undefined) return setJson(text, path, fields);
  let content = text as string;
  let changed = false;
  for (const [key, value] of Object.entries(fields)) {
    const edit = setJson(content, [...path, key], value, keep.includes(key));
    if (!edit.ok) return edit;
    content = edit.content;
    changed ||= edit.changed;
  }
  return { ok: true, changed, content };
}

/** The value at `path` in a JSON text, or undefined when the text or the path is not there. */
export function readJson(text: string | undefined, path: readonly string[] = []): unknown {
  if (text === undefined || text.trim() === '') return undefined;
  let value: unknown = jsonValue(parseJsonc(text));
  for (const key of path) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

// ------------------------------------------------------------------------------------------
// A marked block of lines: Markdown instructions, TOML settings
// ------------------------------------------------------------------------------------------

/** The two lines around Clara's block. The opening line is found by how it starts. */
export interface Markers {
  begin: string;
  end: string;
}

/**
 * Puts `block`, which starts with the opening marker line and ends with the closing one, in
 * place of the block already in `text`, or after the text with one blank line between. Lines
 * outside the block are left exactly as they were, and the block is written with the file's
 * own line endings. A file whose markers are broken (one without the other, two blocks, the
 * closing line first) is left alone: guessing which lines are Clara's could lose a person's.
 */
export function setBlock(text: string | undefined, block: string, markers: Markers): Edit {
  const blockLines = block.split('\n');
  if (!blockLines[0]?.startsWith(markers.begin) || blockLines.at(-1) !== markers.end) {
    throw new Error('The block must start and end with its markers.');
  }
  if (text === undefined || text === '') return { ok: true, changed: true, content: `${block}\n` };
  const crlf = text.includes('\r\n');
  const eol = crlf ? '\r\n' : '\n';
  const lines = text.split('\n');
  const bare = (line: string) => (line.endsWith('\r') ? line.slice(0, -1) : line);
  const begins = lines.flatMap((line, at) => (bare(line).startsWith(markers.begin) ? [at] : []));
  const ends = lines.flatMap((line, at) => (bare(line).trimEnd() === markers.end ? [at] : []));
  if (begins.length === 0 && ends.length === 0) {
    const gap = text.endsWith(eol + eol) ? '' : text.endsWith(eol) ? eol : eol + eol;
    return { ok: true, changed: true, content: `${text}${gap}${blockLines.join(eol)}${eol}` };
  }
  const [begin] = begins;
  const [end] = ends;
  if (begins.length > 1 || ends.length > 1)
    return { ok: false, why: 'it has more than one Clara block' };
  if (end === undefined)
    return {
      ok: false,
      why: `it has the line that opens Clara's block but not the line that closes it`,
    };
  if (begin === undefined)
    return {
      ok: false,
      why: `it has the line that closes Clara's block but not the line that opens it`,
    };
  if (end < begin)
    return {
      ok: false,
      why: `the line that closes Clara's block comes before the line that opens it`,
    };
  const written = blockLines.map((line) => (crlf ? `${line}\r` : line));
  // The closing line keeps whatever ended it, so a file without a final newline keeps none.
  const last = lines[end] as string;
  if (crlf && !last.endsWith('\r')) written[written.length - 1] = markers.end;
  const content = [...lines.slice(0, begin), ...written, ...lines.slice(end + 1)].join('\n');
  return { ok: true, changed: content !== text, content };
}

/** The text with Clara's block, if it has one, taken out: what a person wrote. */
export function outsideBlock(text: string, markers: Markers): string {
  const lines = text.split('\n');
  const bare = (line: string) => line.replace(/\r$/, '');
  const begin = lines.findIndex((line) => bare(line).startsWith(markers.begin));
  const end = lines.findIndex((line) => bare(line).trimEnd() === markers.end);
  if (begin < 0 || end < begin) return text;
  return [...lines.slice(0, begin), ...lines.slice(end + 1)].join('\n');
}

// ------------------------------------------------------------------------------------------
// TOML
// ------------------------------------------------------------------------------------------

/** A TOML key or table name with its spaces and quotes taken out: `mcp_servers."clara"` is `mcp_servers.clara`. */
function tomlKey(text: string): string {
  return text
    .split('.')
    .map((part) => part.trim().replace(/^(["'])(.*)\1$/, '$2'))
    .join('.');
}

/**
 * Whether a TOML text sets anything under the table `name`, as a table header, a dotted key or
 * a key inside a parent table, or sets a parent of it to a value, as `mcp_servers = { … }`
 * does, after which no table under it can be added. It reads line by line and skips comments,
 * which is enough to find a table a person wrote; a key inside a multi-line string could fool
 * it.
 */
export function tomlDefines(text: string, name: string): boolean {
  let table = '';
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (line === '' || line.startsWith('#')) continue;
    const header = /^\[\[?([^\]]+)\]\]?/.exec(line);
    const key = /^([A-Za-z0-9_\-."' ]+?)\s*=/.exec(line);
    if (header !== null) {
      table = tomlKey(header[1] as string);
      if (table === name || table.startsWith(`${name}.`)) return true;
    } else if (key !== null) {
      const full = `${table === '' ? '' : `${table}.`}${tomlKey(key[1] as string)}`;
      if (full === name || full.startsWith(`${name}.`) || name.startsWith(`${full}.`)) return true;
    }
  }
  return false;
}

/**
 * Whether a setting comes after Clara's block in a TOML text before any table header. TOML
 * reads such a setting as part of the table the block opens, so it would be Clara's table's.
 */
export function tomlAfterBlock(text: string, markers: Markers): boolean {
  const lines = text.split('\n').map((line) => line.replace(/\r$/, '').trim());
  const end = lines.indexOf(markers.end);
  if (end < 0) return false;
  for (const line of lines.slice(end + 1)) {
    if (line === '' || line.startsWith('#')) continue;
    return !line.startsWith('[');
  }
  return false;
}

/** A TOML string or array of strings. TOML's basic strings escape as JSON's do. */
export function tomlValue(value: string | readonly string[]): string {
  return typeof value === 'string'
    ? JSON.stringify(value)
    : `[${value.map((item) => JSON.stringify(item)).join(', ')}]`;
}
