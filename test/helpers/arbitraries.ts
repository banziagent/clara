/** Generators of valid board records and of text that tries to break the file format. */
import { isAgentName, isPersonName, isSlug } from '../../library/model/ids.js';
import { TICKET_KEYS } from '../../library/model/schemas.js';
import type { Ticket } from '../../library/model/types.js';
import { EFFORTS, PRIORITIES, STATUSES, TICKET_TYPES } from '../../library/model/types.js';
import { isBranchName, isLabel, isSingleLine } from '../../library/model/values.js';
import { fc } from './property.js';

const chars = (text: string) => fc.constantFrom(...text);
const CARRIAGE_RETURN = String.fromCharCode(13);

/** Every character that means something to YAML, plus a few that mean nothing. */
const YAML_ALPHABET = 'ab Z09.,:;#-_+~!?*&%@<>=|/()[]{}$^\'"\\`\n\té';

/** Words and shapes a YAML reader is tempted to read as something other than text. */
export const YAML_TRAPS = [
  'null',
  'Null',
  'true',
  'False',
  'yes',
  'no',
  'on',
  'off',
  'y',
  'n',
  '~',
  '',
  '0',
  '007',
  '1e3',
  '0x1F',
  '0o17',
  '1_000',
  '12:30',
  '1.2.3',
  '2026-12-01',
  '2026-11-16T18:02:11Z',
  '.5',
  '-1',
  '+1',
  '.inf',
  '.nan',
  '---',
  '...',
  '- item',
  'key: value',
  'a: b: c',
  '# comment',
  'text # not a comment',
  '[list]',
  '{map}',
  '"quoted"',
  "'single'",
  '&anchor',
  '*alias',
  '!tag',
  '!!binary x',
  '|',
  '>',
  '%YAML 1.2',
  '@at',
  '`tick`',
  '<<',
  '=',
  'trailing:',
  'ends with space ',
  ' starts with space',
  'tab\tinside',
  'two\nlines',
  'back\\slash',
  'x'.repeat(241),
] as const;

/** Any text at all, weighted towards text that looks like YAML. */
export const anyText: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...YAML_TRAPS),
  fc.string({ unit: chars(YAML_ALPHABET), maxLength: 24 }),
  fc.string({ unit: 'grapheme', maxLength: 24 }),
  fc.string({ unit: 'binary', maxLength: 24 }),
);

/** One line with no control characters and no space at either end, as a title must be. */
export const singleLine: fc.Arbitrary<string> = anyText
  .map((text) =>
    [...text]
      .filter((char) => isSingleLine(`a${char}a`))
      .join('')
      .trim(),
  )
  .filter((text) => text.length >= 1 && text.length <= 200);

export const ticketId: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom('GEN', 'AB', 'X9', 'PLATFORM'), fc.integer({ min: 1, max: 999_999_999 }))
  .map(([key, number]) => `${key}-${number}`);

export const sprintId: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 999_999 })
  .map((number) => `S${number}`);

/** Canonical: UTC, to the second. */
export const timestamp: fc.Arbitrary<string> = fc
  .integer({ min: 0, max: 4_102_444_800 })
  .map((seconds) => `${new Date(seconds * 1000).toISOString().slice(0, 19)}Z`);

export const calendarDate: fc.Arbitrary<string> = timestamp.map((text) => text.slice(0, 10));

const NAME_ALPHABET = 'abcxyz019._-';

export const slug: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('v0.2.0', '1.0', '2026.11', 'null', 'true', '42', 'beta_1', 'on'),
  fc.string({ unit: chars(`${NAME_ALPHABET}ABZ`), minLength: 1, maxLength: 20 }).filter(isSlug),
);

export const agentName: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('claude', 'codex', 'gemini', 'no', '7'),
  fc.string({ unit: chars(NAME_ALPHABET), minLength: 1, maxLength: 16 }).filter(isAgentName),
);

export const personName: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('sherwin', 'bharat', 'null', 'true', 'y', '123', 'zoë'),
  fc
    .string({ unit: chars(`${NAME_ALPHABET}éß日`), minLength: 1, maxLength: 16 })
    .filter(isPersonName),
);

export const assignee: fc.Arbitrary<string> = fc.oneof(
  personName,
  agentName.map((name) => `agent:${name}`),
);

export const label: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('auth', 'good first issue', 'c#', 'area:auth', 'kind/bug', 'true', '2fa', '1.5'),
  fc.string({ unit: chars('abZ09é ._/+#:-'), minLength: 1, maxLength: 20 }).filter(isLabel),
);

export const rank: fc.Arbitrary<string> = fc.string({
  unit: chars('0123456789abcxyz'),
  maxLength: 12,
});

export const branch: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('clara/gen-12-add-email-sign-in', 'main', '123', 'fix/0x1F'),
  fc.string({ unit: chars('abZ019._/-'), minLength: 1, maxLength: 30 }).filter(isBranchName),
);

export const pullRequest: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 1, max: 999_999_999 }).map(String),
  fc.constantFrom('https://github.com/acme/app/pull/42', 'https://example.com/pr?id=1&x=[2]'),
);

export const points: fc.Arbitrary<number> = fc
  .oneof(
    fc.constantFrom(0, 0.5, 1, 2, 3, 5, 8, 13, 1000),
    fc.integer({ min: 0, max: 1000 }),
    fc.double({ min: 0, max: 1000, noNaN: true }),
  )
  .map((value) => (value === 0 ? 0 : value));

/** A Markdown body the way Clara stores one: no blank lines before it, no whitespace after. */
export const body: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      fc.constantFrom(
        '',
        '---',
        '## Acceptance criteria',
        '## Handoff',
        '- [ ] One thing',
        '- [x] Another',
        '```',
        '~~~',
        'id: FAKE-1',
      ),
      anyText,
    ),
    { maxLength: 8 },
  )
  .map((lines) => lines.join('\n').split(CARRIAGE_RETURN).join('').replace(/^\n+/, '').trimEnd());

const FORBIDDEN_KEYS = ['__proto__', 'constructor', 'prototype'];

/** A key that cannot reach an object's prototype. */
export const safeKey: fc.Arbitrary<string> = fc
  .oneof(
    fc.constantFrom('team', 'estimate_source', 'yes', 'null', '1', 'has space', 'a:b', ''),
    fc.string({ maxLength: 10 }),
  )
  .filter((key) => !FORBIDDEN_KEYS.includes(key));

const number: fc.Arbitrary<number> = fc
  .oneof(fc.integer(), fc.double())
  .map((value) => (value === 0 ? 0 : value));

const scalar: fc.Arbitrary<unknown> = fc.oneof(anyText, number, fc.boolean(), fc.constant(null));

/** Any value a YAML file can hold: text, numbers, lists and maps, nested a few levels. */
export const yamlValue: fc.Arbitrary<unknown> = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { maxDepth: 3 },
    scalar,
    fc.array(scalar, { maxLength: 4 }),
    fc.array(tie('value'), { maxLength: 3 }),
    fc.dictionary(fc.constantFrom('name', 'seats', 'tags', 'on', 'x-y'), scalar, {
      maxKeys: 3,
      noNullPrototype: true,
    }),
    fc.dictionary(safeKey, tie('value'), { maxKeys: 3, noNullPrototype: true }),
  ),
})).value;

/** Front matter keys Clara does not know, with any values. Never empty. */
export const extra: fc.Arbitrary<Record<string, unknown>> = fc.dictionary(
  safeKey.filter((key) => !(TICKET_KEYS as readonly string[]).includes(key)),
  yamlValue,
  { minKeys: 1, maxKeys: 3, noNullPrototype: true },
);

/** A valid ticket in the form `parseTicket` returns: canonical times, no repeated ids. */
export const ticket: fc.Arbitrary<Ticket> = fc.record(
  {
    id: ticketId,
    title: singleLine,
    type: fc.constantFrom(...TICKET_TYPES),
    status: fc.constantFrom(...STATUSES),
    priority: fc.constantFrom(...PRIORITIES),
    points,
    assignee,
    labels: fc.uniqueArray(label, { maxLength: 4 }),
    epic: ticketId,
    parent: ticketId,
    sprint: sprintId,
    release: slug,
    depends_on: fc.uniqueArray(ticketId, { maxLength: 3 }),
    links: fc.record(
      {
        relates: fc.uniqueArray(ticketId, { maxLength: 2 }),
        duplicates: fc.uniqueArray(ticketId, { maxLength: 2 }),
      },
      { noNullPrototype: true },
    ),
    due: calendarDate,
    rank,
    branch,
    pr: pullRequest,
    model: fc.oneof(
      fc.constantFrom('haiku', 'sonnet', 'opus', 'fable'),
      fc.stringMatching(/^claude-[a-z0-9][a-z0-9.-]{0,20}$/),
    ),
    effort: fc.constantFrom(...EFFORTS),
    blocked_reason: anyText,
    blocked_question: anyText,
    created: timestamp,
    updated: timestamp,
    started: timestamp,
    completed: timestamp,
    refined: timestamp,
    body,
    extra,
  },
  {
    requiredKeys: [
      'id',
      'title',
      'type',
      'status',
      'priority',
      'labels',
      'depends_on',
      'links',
      'rank',
      'created',
      'updated',
      'body',
    ],
    noNullPrototype: true,
  },
);

// ---------------------------------------------------------------------------------------
// Text on the edges of the rules, for holding two readers of a rule equal
// ---------------------------------------------------------------------------------------

/**
 * Pieces that sit on the edges of Clara's name and text rules: device names, `..`, `//`,
 * reserved words, separators, letters outside ASCII, a character outside the BMP, and space
 * that `trim` sees but a regex might not.
 */
const EDGE_PIECES = [
  'a',
  'Z',
  '0',
  '9',
  'é',
  '日',
  '😀',
  '.',
  '..',
  '-',
  '_',
  ' ',
  '/',
  '//',
  '\\',
  '@',
  ':',
  '#',
  '+',
  ',',
  '\t',
  '\n',
  '\u0085',
  ' ',
  ' ',
  '﻿',
  'con',
  'NUL',
  'Com1',
  'lpt9',
  'aux',
  'prn',
  'com10',
  'system',
  'agent',
  'agent:',
  '.lock',
  'https://',
  'x'.repeat(38),
] as const;

/** Text built from {@link EDGE_PIECES}, or any text at all. */
export const edgyText: fc.Arbitrary<string> = fc.oneof(
  fc.array(fc.constantFrom(...EDGE_PIECES), { maxLength: 8 }).map((pieces) => pieces.join('')),
  anyText,
);

/**
 * Text within two characters of `max`, some of them outside the BMP, where counting UTF-16
 * units and counting characters disagree.
 */
export function nearLength(max: number): fc.Arbitrary<string> {
  return fc
    .integer({ min: Math.max(0, max - 2), max: max + 2 })
    .chain((count) =>
      fc.array(fc.constantFrom('a', 'é', '😀'), { minLength: count, maxLength: count }),
    )
    .map((characters) => characters.join(''));
}

const two = (n: number) => String(n).padStart(2, '0');

/**
 * Dates and times shaped right but often wrong: months and days past the end, hours past
 * 23, offsets past the clock, and the first and last days of the four-digit years.
 */
export const roughTimestamp: fc.Arbitrary<string> = fc
  .record({
    year: fc.oneof(fc.constantFrom(0, 1900, 2000, 2028, 9999), fc.integer({ min: 0, max: 9999 })),
    month: fc.oneof(fc.constantFrom(1, 2, 12), fc.integer({ min: 0, max: 13 })),
    day: fc.oneof(fc.constantFrom(1, 28, 29, 30, 31), fc.integer({ min: 0, max: 32 })),
    hour: fc.integer({ min: 0, max: 25 }),
    minute: fc.integer({ min: 0, max: 60 }),
    second: fc.integer({ min: 0, max: 60 }),
    fraction: fc.constantFrom('', '.5', '.123456789', '.1234567890'),
    zone: fc.constantFrom(
      'Z',
      '+00:00',
      '-00:00',
      '+00:30',
      '-01:00',
      '+14:00',
      '+24:00',
      '+02:60',
    ),
  })
  .map(
    (t) =>
      `${String(t.year).padStart(4, '0')}-${two(t.month)}-${two(t.day)}T${two(t.hour)}:${two(t.minute)}:${two(t.second)}${t.fraction}${t.zone}`,
  );
