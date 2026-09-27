/**
 * Small value checks shared by the schemas, the file codecs and the operations: timestamps,
 * calendar dates, labels, branch names. Each one is a pure function of its argument.
 */

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** One label. Colons and slashes are common (`area:auth`, `kind/bug`); commas never are. */
const LABEL = /^[\p{L}\p{N}][\p{L}\p{N} ._/+#:-]{0,48}$/u;
/**
 * A git branch name Clara is willing to pass to git. It cannot start with a dash, so it can
 * never be read as an option, and it has none of the sequences git itself refuses.
 */
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const PULL_REQUEST = /^(?:[1-9][0-9]{0,8}|https:\/\/[^\s<>"'`\\]{1,300})$/;

/**
 * Reads a date and time written with a zone (`2026-11-16T18:02:11Z`, or with an offset or
 * fractional seconds) and returns it the one way Clara writes it: UTC, to the second.
 * Returns undefined for anything else.
 */
export function canonicalTimestamp(text: string): string | undefined {
  if (!TIMESTAMP.test(text)) return undefined;
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) return undefined;
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

export function isTimestamp(text: string): boolean {
  return canonicalTimestamp(text) !== undefined;
}

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isDate(text: string): boolean {
  const match = DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export function isLabel(text: string): boolean {
  return LABEL.test(text) && !text.endsWith(' ');
}

export function isBranchName(text: string): boolean {
  return (
    BRANCH.test(text) &&
    !text.includes('..') &&
    !text.includes('//') &&
    !text.endsWith('/') &&
    !text.endsWith('.') &&
    !text.endsWith('.lock')
  );
}

/** A pull request is its number or its https address. */
export function isPullRequest(text: string): boolean {
  return PULL_REQUEST.test(text);
}

/** One line of text with no control characters and no space at either end. */
export function isSingleLine(text: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  return text === text.trim() && !/[\u0000-\u001f\u007f\u0085\u2028\u2029]/.test(text);
}

/** Removes duplicates, keeping the first of each and the original order. */
export function unique<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}
