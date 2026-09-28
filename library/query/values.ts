/**
 * Gives one written value its meaning, according to the kind of field it belongs to.
 * Each reader returns the value, or an error that points at the value and, when a known
 * word is close, suggests it.
 */
import { closest } from '../errors.js';
import { PRESENCE_ALIASES } from './fields.js';
import type { RawValue } from './lexer.js';
import { problem, shown } from './problems.js';
import {
  QUERY_FLAGS,
  QUERY_PRESENCE,
  QUERY_SORT_KEYS,
  type QueryError,
  type QueryFieldInfo,
  type QueryFieldKind,
  type QueryValue,
  type SortKey,
} from './types.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const UNIT_MS = new Map([
  ['m', MINUTE],
  ['h', 60 * MINUTE],
  ['d', DAY],
  ['w', 7 * DAY],
]);

// Every pattern below is anchored and has no nested repetition, so none can backtrack badly.
const NUMBER_ID = /^#?([1-9][0-9]{0,8})$/;
const FULL_ID = /^([A-Za-z][A-Za-z0-9]{1,7})-([1-9][0-9]{0,8})$/;
const SPRINT_ID = /^[sS]?([1-9][0-9]{0,5})$/;
const NUMBER = /^[0-9]{1,9}(?:\.[0-9]{1,6})?$/;
const LIMIT = /^[1-9][0-9]{0,8}$/;
const DAY_TEXT = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const MOMENT =
  /^([0-9]{4}-[0-9]{2}-[0-9]{2})T((?:[01][0-9]|2[0-3]):[0-5][0-9])(?::([0-5][0-9])(?:\.([0-9]{1,9}))?)?(Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])?$/;
const DURATION = /^([0-9]{1,6})([mhdw])$/;

type Reader = (info: QueryFieldInfo, raw: RawValue) => QueryValue | QueryError;

function oneOf<T extends string>(list: readonly T[], word: string): word is T {
  return (list as readonly string[]).includes(word);
}

/** An error about one value, suggesting the nearest of the fixed words the field knows. */
function wrong(info: QueryFieldInfo, raw: RawValue, message: string): QueryError {
  return problem(raw, message, closest(raw.text, info.values));
}

const readEnum: Reader = (info, raw) => {
  const word = raw.text.toLowerCase();
  if (info.values.includes(word)) return { kind: 'word', text: word };
  return wrong(
    info,
    raw,
    `${shown(raw.text)} is not a ${info.name}. Use one of: ${info.values.join(', ')}.`,
  );
};

/** A person or a release: free text with wildcards, or one of the field's own words. */
const readNamed: Reader = (info, raw) => {
  // People are mentioned as @name, so a person may be written that way. No name holds an @.
  let skip = 0;
  if (info.kind === 'person') {
    while (raw.text.charAt(skip) === '@') skip += 1;
    if (skip === raw.text.length) skip = 0;
  }
  const text = raw.text.slice(skip);
  const word = text.toLowerCase();
  // Quoting a word turns its special meaning off: assignee:"none" is a person called none.
  if (!raw.quoted && (word === 'me' || word === 'none') && info.values.includes(word)) {
    return { kind: 'keyword', text: word };
  }
  const parts = [(raw.parts[0] as string).slice(skip), ...raw.parts.slice(1)];
  return { kind: 'pattern', text, parts };
};

const readPattern: Reader = (_info, raw) => ({
  kind: 'pattern',
  text: raw.text,
  parts: raw.parts,
});

const readTicket: Reader = (info, raw) => {
  const allowsNone = info.values.includes('none');
  if (allowsNone && raw.text.toLowerCase() === 'none') return { kind: 'keyword', text: 'none' };
  const bare = NUMBER_ID.exec(raw.text);
  if (bare) {
    const number = Number(bare[1]);
    return { kind: 'ticket', text: String(number), number };
  }
  const full = FULL_ID.exec(raw.text);
  if (full) {
    const key = (full[1] as string).toUpperCase();
    const number = Number(full[2]);
    return { kind: 'ticket', text: `${key}-${number}`, number, key };
  }
  const forms = allowsNone
    ? 'a number such as 12, a full id such as GEN-12, or none'
    : 'a number such as 12 or a full id such as GEN-12';
  return wrong(info, raw, `${shown(raw.text)} is not a ticket id. Write ${forms}.`);
};

const readSprint: Reader = (info, raw) => {
  const word = raw.text.toLowerCase();
  if (word === 'active' || word === 'none') return { kind: 'keyword', text: word };
  const id = SPRINT_ID.exec(raw.text);
  if (id) return { kind: 'sprint', text: `S${id[1] as string}` };
  return wrong(
    info,
    raw,
    `${shown(raw.text)} is not a sprint. Write active, none, or a sprint id such as S2.`,
  );
};

const readNumber: Reader = (info, raw) => {
  if (!NUMBER.test(raw.text)) {
    return problem(
      raw,
      `${shown(raw.text)} is not a number. Write a plain number, as in ${info.example}.`,
    );
  }
  const value = Number(raw.text);
  return { kind: 'number', text: String(value), value };
};

/** Midnight UTC at the start of a `YYYY-MM-DD` day, or undefined when there is no such day. */
function startOfDay(day: string): number | undefined {
  const ms = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)));
  return new Date(ms).toISOString().startsWith(day) ? ms : undefined;
}

/** `HH:MM` as a number of milliseconds. */
function clock(text: string): number {
  return (Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5))) * MINUTE;
}

/**
 * Reads an ISO date-time. The range it returns is as wide as the time was precise: a minute
 * when no seconds were written, a second, or a millisecond. Without a zone the time is UTC.
 */
function readMoment(text: string): { start: number; end: number } | undefined {
  const match = MOMENT.exec(text);
  if (!match) return undefined;
  const midnight = startOfDay(match[1] as string);
  if (midnight === undefined) return undefined;
  const [, , time, seconds, fraction, zone] = match;
  let start = midnight + clock(time as string);
  let step = MINUTE;
  if (seconds !== undefined) {
    start += Number(seconds) * 1000;
    step = 1000;
  }
  if (fraction !== undefined) {
    start += Number(fraction.padEnd(3, '0').slice(0, 3));
    step = 1;
  }
  if (zone !== undefined && zone !== 'Z') {
    const ahead = zone.startsWith('+') ? 1 : -1;
    start -= ahead * clock(zone.slice(1));
  }
  return { start, end: start + step };
}

const readDate: Reader = (info, raw) => {
  const text = raw.text;
  if (text.toLowerCase() === 'today') return { kind: 'keyword', text: 'today' };
  const start = DAY_TEXT.test(text) ? startOfDay(text) : undefined;
  if (start !== undefined) return { kind: 'date', text, start, end: start + DAY };
  const upper = text.toUpperCase();
  const moment = readMoment(upper);
  if (moment) return { kind: 'date', text: upper, ...moment };
  const duration = DURATION.exec(text);
  if (duration) {
    const amount = Number(duration[1]);
    const unit = duration[2] as string;
    return {
      kind: 'duration',
      text: `${amount}${unit}`,
      ms: amount * (UNIT_MS.get(unit) as number),
    };
  }
  // Units are lower case on purpose. An upper-case M is not turned into minutes, because many
  // people mean months by it.
  const lower = text.toLowerCase();
  const fix = DURATION.test(lower) && !text.endsWith('M') ? lower : closest(text, info.values);
  return problem(
    raw,
    `${shown(text)} is not a date or a duration. Write a date (2026-12-01), a date and time (2026-12-01T09:00Z), today, or a duration such as 7d (m for minutes, h for hours, d for days, w for weeks).`,
    fix,
  );
};

const readFlag: Reader = (info, raw) => {
  const word = raw.text.toLowerCase();
  if (oneOf(QUERY_FLAGS, word)) return { kind: 'flag', text: word };
  return wrong(
    info,
    raw,
    `${shown(raw.text)} is not a word "is:" knows. Use one of: ${QUERY_FLAGS.join(', ')}.`,
  );
};

const readPresence: Reader = (info, raw) => {
  const written = raw.text.toLowerCase();
  const word = PRESENCE_ALIASES.get(written) ?? written;
  if (oneOf(QUERY_PRESENCE, word)) return { kind: 'presence', text: word };
  return wrong(
    info,
    raw,
    `${shown(raw.text)} is not a word "${info.name}:" knows. Use one of: ${QUERY_PRESENCE.join(', ')}.`,
  );
};

/** The kinds of field that filter tickets. */
export type FilterKind = Exclude<QueryFieldKind, 'sort' | 'limit'>;

/** How to read one value for each kind of filtering field. */
export const VALUE_READERS: Record<FilterKind, Reader> = {
  enum: readEnum,
  person: readNamed,
  list: readPattern,
  ticket: readTicket,
  sprint: readSprint,
  name: readNamed,
  number: readNumber,
  text: readPattern,
  date: readDate,
  flag: readFlag,
  presence: readPresence,
};

/** Reads one key of a `sort:` list, such as `rank` or `-priority`. */
export function readSortKey(raw: RawValue): SortKey | QueryError {
  const descending = raw.text.startsWith('-');
  const word = (descending ? raw.text.slice(1) : raw.text).toLowerCase();
  if (oneOf(QUERY_SORT_KEYS, word)) return { key: word, descending };
  const near = closest(word, QUERY_SORT_KEYS);
  return problem(
    raw,
    `Cannot sort by ${shown(raw.text)}. The sort keys are: ${QUERY_SORT_KEYS.join(', ')}.`,
    near && (descending ? `-${near}` : near),
  );
}

/** Reads the number of a `limit:`, or undefined when the text is not a whole number above zero. */
export function readLimit(text: string): number | undefined {
  return LIMIT.test(text) ? Number(text) : undefined;
}
