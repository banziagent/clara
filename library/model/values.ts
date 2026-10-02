/**
 * Small value checks shared by the schemas, the file codecs and the operations: timestamps,
 * calendar dates, labels, branch names. Each one is a pure function of its argument.
 */

const TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** One label. Colons and slashes are common (`area:auth`, `kind/bug`); commas never are. */
const LABEL = /^[\p{L}\p{N}][\p{L}\p{N} ._/+#:-]{0,48}$/u;
/**
 * A git branch name Clara is willing to pass to git. It cannot start with a dash, so it can
 * never be read as an option, and it has none of the sequences git itself refuses.
 */
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const PULL_REQUEST = /^(?:[1-9][0-9]{0,8}|https:\/\/[^\s<>"'`\\]{1,300})$/;

/** True when the day exists in that month: 2028-02-29 does, 2026-02-29 and 2026-04-31 do not. */
function isRealDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days =
    month === 2
      ? leap
        ? 29
        : 28
      : month === 4 || month === 6 || month === 9 || month === 11
        ? 30
        : 31;
  return day <= days;
}

/**
 * Reads a date and time written with a zone (`2026-11-16T18:02:11Z`, or with an offset or
 * fractional seconds) and returns it the one way Clara writes it: UTC, to the second.
 * Returns undefined for anything else, including a day or time that does not exist.
 * `Date.parse` would roll 2026-02-30 over to March 2 and read 24:00 as the next day, which
 * turns a mistake in a file into a different date without a word.
 */
export function canonicalTimestamp(text: string): string | undefined {
  const match = TIMESTAMP.exec(text);
  if (!match) return undefined;
  const [, year, month, day, hour, minute, second, fraction, zone] = match as unknown as string[];
  if (!isRealDay(Number(year), Number(month), Number(day))) return undefined;
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return undefined;
  // Already written the one way: every ticket's timestamps are, so reading a board of
  // thousands of tickets skips the conversion below (docs/BENCHMARKS.md).
  if (zone === 'Z' && fraction === undefined) return text;
  if (zone !== 'Z' && (Number(zone?.slice(1, 3)) > 23 || Number(zone?.slice(4)) > 59)) {
    return undefined;
  }
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) return undefined;
  const iso = new Date(ms).toISOString();
  // An offset can carry a time past year 9999 or before year 0, which has no four-digit form.
  return iso.length === 24 ? `${iso.slice(0, 19)}Z` : undefined;
}

export function isTimestamp(text: string): boolean {
  return canonicalTimestamp(text) !== undefined;
}

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isDate(text: string): boolean {
  const match = DATE.exec(text);
  return match !== null && isRealDay(Number(match[1]), Number(match[2]), Number(match[3]));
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
