/**
 * Small value checks shared by the schemas, the file codecs and the operations: timestamps,
 * calendar dates, labels, branch names. Each one is a pure function of its argument.
 *
 * The rules are whole patterns where a pattern can say them, so the JSON Schemas Clara
 * publishes say exactly what Clara checks (CLA-4). Every pattern is read with the `u` flag,
 * as JSON Schema validators read them, so a length counts characters, not UTF-16 units.
 */

/**
 * A day the calendar has, written `YYYY-MM-DD`: months of 31 days, months of 30, February to
 * the 28th, and February 29 in a leap year, one divisible by 4 but not by 100, or by 400.
 * So 2028-02-29 and 2000-02-29 are days; 2026-02-29, 1900-02-29 and 2026-04-31 are not.
 */
const DAY =
  '(?:\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|02-(?:0[1-9]|1\\d|2[0-8]))' +
  '|(?:\\d\\d(?:0[48]|[2468][048]|[13579][26])|(?:[02468][048]|[13579][26])00)-02-29)';
/** A time on a 24-hour clock, to the second, with up to nine digits of a fraction. */
const CLOCK = '(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d{1,9})?';
const ZONE = '(?:Z|[+-](?:[01]\\d|2[0-3]):[0-5]\\d)';

export const DATE = new RegExp(`^${DAY}$`, 'u');
/** A date and time with a zone, every part of it on the calendar and on the clock. */
export const TIMESTAMP = new RegExp(`^${DAY}T${CLOCK}${ZONE}$`, 'u');
/**
 * {@link TIMESTAMP} for the published schemas, which cannot do the sum that says whether an
 * offset takes the first day of year 0 or the last of year 9999 out of four-digit years. They
 * refuse an offset ahead of UTC on the first and one behind it on the last; Clara reads the
 * ones that stay in range.
 */
export const TIMESTAMP_PATTERN = new RegExp(
  `^(?!0000-01-01T.*\\+(?!00:00$))(?!9999-12-31T.*-(?!00:00$))${DAY}T${CLOCK}${ZONE}$`,
  'u',
);
/**
 * One label: a letter or digit, then letters, digits, spaces and `._/+#:-`, at most 49, with
 * no space at the end. Colons and slashes are common (`area:auth`, `kind/bug`); commas never are.
 */
export const LABEL = /^[\p{L}\p{N}](?:[\p{L}\p{N} ._/+#:-]{0,47}[\p{L}\p{N}._/+#:-])?$/u;
/**
 * A git branch name Clara is willing to pass to git. It cannot start with a dash, so it can
 * never be read as an option, and it has none of the sequences git itself refuses: `..`, `//`,
 * and a `/`, `.` or `.lock` at the end.
 */
export const BRANCH =
  /^(?!.*\.\.)(?!.*\/\/)(?!.*(?:\/|\.|\.lock)$)[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/u;
/** A model Claude Code takes: one of its aliases, or a full id such as `claude-sonnet-5-5`. */
export const MODEL = /^(?:haiku|sonnet|opus|fable|claude-[a-z0-9][a-z0-9.-]{0,63})$/u;
/**
 * A model another chat agent takes, such as `gpt-5-codex` or `gemini-2.5-pro`: letters,
 * digits and `.`, `_`, `:`, `/`, `-`, starting with a letter or digit, so it is never read as
 * an option. Every model Claude Code takes is one of these too.
 */
export const AGENT_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/u;
export const PULL_REQUEST = /^(?:[1-9][0-9]{0,8}|https:\/\/[^\s<>"'`\\]{1,300})$/u;
/** One line with no control characters and no space at either end, as `trim` sees space. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
export const SINGLE_LINE = /^(?!\s)(?!.*\s$)[^\u0000-\u001f\u007f\u0085\u2028\u2029]*$/u;

/**
 * Reads a date and time written with a zone (`2026-11-16T18:02:11Z`, or with an offset or
 * fractional seconds) and returns it the one way Clara writes it: UTC, to the second.
 * Returns undefined for anything else, including a day or time that does not exist.
 * `Date.parse` would roll 2026-02-30 over to March 2 and read 24:00 as the next day, which
 * turns a mistake in a file into a different date without a word.
 */
export function canonicalTimestamp(text: string): string | undefined {
  if (!TIMESTAMP.test(text)) return undefined;
  // Already written the one way, in Z to the second, which is the only form 20 long: every
  // ticket's timestamps are, so reading thousands skips the conversion below (BENCHMARKS.md).
  if (text.length === 20) return text;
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
  return DATE.test(text);
}

export function isLabel(text: string): boolean {
  return LABEL.test(text);
}

export function isBranchName(text: string): boolean {
  return BRANCH.test(text);
}

/** A pull request is its number or its https address. */
export function isPullRequest(text: string): boolean {
  return PULL_REQUEST.test(text);
}

/** One line of text with no control characters and no space at either end. */
export function isSingleLine(text: string): boolean {
  return SINGLE_LINE.test(text);
}

/** Removes duplicates, keeping the first of each and the original order. */
export function unique<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

/**
 * Keys that would reach an object's prototype instead of becoming a field. Front matter that
 * uses one, at any depth, is refused; `config.json` and views ignore them.
 */
export const PROTOTYPE_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);
