/**
 * A Markdown file with a front matter block: the shape of tickets, sprints, releases and
 * agent profiles.
 *
 * ```
 * ---
 * key: value
 * ---
 *
 * Markdown body.
 * ```
 */
import type { z } from 'zod';
import { fail } from '../errors.js';
import { describeIssues, schemaIssues } from '../model/schemas.js';
import { parseYamlMap, writeYamlMap } from './yaml.js';

export interface RawDocument {
  /** The text between the fences, with a trailing newline. */
  yaml: string;
  /** The Markdown after the closing fence: no blank lines before it, no whitespace after. */
  body: string;
}

/** Line endings as Clara writes them, and no byte-order mark. */
export function normalizeText(text: string): string {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const body = start === 1 ? text.slice(1) : text;
  return body.includes('\r') ? body.replace(/\r\n?/g, '\n') : body;
}

function isFence(line: string): boolean {
  return line === '---' || (line.startsWith('---') && line.trimEnd() === '---');
}

/** Splits a file into front matter and body, or returns undefined when it has no front matter. */
export function splitDocument(input: string): RawDocument | undefined {
  const text = normalizeText(input);
  const firstBreak = text.indexOf('\n');
  if (firstBreak === -1 || !isFence(text.slice(0, firstBreak))) return undefined;
  let lineStart = firstBreak + 1;
  while (lineStart <= text.length) {
    let lineEnd = text.indexOf('\n', lineStart);
    if (lineEnd === -1) lineEnd = text.length;
    if (isFence(text.slice(lineStart, lineEnd))) {
      return {
        yaml: text.slice(firstBreak + 1, lineStart),
        body: text
          .slice(lineEnd + 1)
          .replace(/^\n+/, '')
          .trimEnd(),
      };
    }
    lineStart = lineEnd + 1;
  }
  return undefined;
}

/**
 * The whole file: fences, front matter lines, a blank line, the body, one final newline. The
 * body's line endings are written as they will be read, so a lone carriage return in a
 * description is a line break on disk too, not one that appears only after a read.
 */
export function writeDocument(entries: readonly (readonly [string, unknown])[], body: string) {
  const text = normalizeText(body).replace(/^\n+/, '').trimEnd();
  return `---\n${writeYamlMap(entries)}---\n${text === '' ? '' : `\n${text}\n`}`;
}

export interface FrontResult<T> {
  front: T;
  /** Keys Clara does not know, in the order they appeared. Absent when there are none. */
  extra?: Record<string, unknown>;
  body: string;
}

export interface FrontOptions {
  /** A phrase for messages: "ticket", "sprint". */
  what: string;
  keys: readonly string[];
  /** Keys whose `null` means something and must reach the schema. Other nulls count as absent. */
  keepNull?: readonly string[];
  /** Keys a person may naturally write as a number that Clara stores as text. */
  textKeys?: readonly string[];
}

/**
 * Reads a front matter file against a schema. Known keys are validated; unknown keys are
 * returned untouched so they can be written back (C4.7).
 */
export function readFront<S extends z.ZodType>(
  text: string,
  schema: S,
  options: FrontOptions,
): FrontResult<z.output<S>> {
  const document = splitDocument(text);
  if (!document) {
    throw fail(
      'PARSE_ERROR',
      `The ${options.what} file has no front matter.`,
      'The file must start with a line of three dashes, then "key: value" lines, then another line of three dashes.',
    );
  }
  const raw = parseYamlMap(document.yaml);
  const known: Record<string, unknown> = {};
  let extra: Record<string, unknown> | undefined;
  for (const key of Object.keys(raw)) {
    const value = raw[key];
    if (!options.keys.includes(key)) {
      extra ??= {};
      extra[key] = value;
    } else if (value !== null || options.keepNull?.includes(key)) {
      known[key] =
        typeof value === 'number' && options.textKeys?.includes(key) ? `${value}` : value;
    }
  }
  const result = schema.safeParse(known);
  if (!result.success) {
    throw fail(
      'PARSE_ERROR',
      `The ${options.what}'s front matter is not valid. ${describeIssues(schemaIssues(result.error))}.`,
      'Fix those fields. Text that looks like a number, such as a title of 404, needs quotes.',
    );
  }
  return extra
    ? { front: result.data, extra, body: document.body }
    : { front: result.data, body: document.body };
}

/** Known keys in their fixed order, then the unknown ones as they were found. */
export function frontEntries(
  keys: readonly string[],
  front: Readonly<Record<string, unknown>>,
  extra: Readonly<Record<string, unknown>> | undefined,
): [string, unknown][] {
  const entries: [string, unknown][] = keys.map((key) => [key, front[key]]);
  if (extra) {
    for (const key of Object.keys(extra)) {
      if (!keys.includes(key)) entries.push([key, extra[key]]);
    }
  }
  return entries;
}
