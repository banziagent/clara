import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import {
  MAX_QUERY_DEPTH,
  MAX_QUERY_LENGTH,
  mustParseQuery,
  parseQuery,
  QUERY_FIELDS,
  QUERY_FLAGS,
  QUERY_PRESENCE,
  QUERY_SORT_KEYS,
} from '../../../library/query/index.js';
import { refused } from './board.js';
import { fieldRow, fieldTable } from './reference.js';

const DOC = readFileSync(new URL('../../../docs/QUERY.md', import.meta.url), 'utf8');
const FENCE = '```';

/** The doc cut in two: the lines inside fenced blocks of each language, and all other lines. */
function cut(): { blocks: Map<string, string[]>; prose: string[] } {
  const blocks = new Map<string, string[]>();
  const prose: string[] = [];
  let block: string[] | undefined;
  for (const line of DOC.split('\n')) {
    if (!line.startsWith(FENCE)) {
      (block ?? prose).push(line);
    } else if (block) {
      block = undefined;
    } else {
      const language = line.slice(FENCE.length);
      block = blocks.get(language) ?? [];
      blocks.set(language, block);
    }
  }
  return { blocks, prose };
}

const { blocks, prose } = cut();
const fenced = (language: string): string => (blocks.get(language) ?? []).join('\n');

/** Every piece of text the doc sets in backticks outside its fenced blocks, each one once. */
const SPANS = [
  ...new Set(Array.from(prose.join('\n').matchAll(/`([^`\n]+)`/g), (match) => match[1] as string)),
];

/** Text in backticks that is a piece of the language or of the API, not a whole query. */
const PIECES = [
  'is:',
  'has:',
  'no:',
  'sort:',
  'limit:',
  '-',
  'and',
  'or',
  'not',
  'agent:name',
  '{ ok: false, error }',
];

/** Queries the doc shows as mistakes. */
const MISTAKES = [
  'type:bug - label:urgent',
  'status!=done',
  'http://example.com',
  'due<2026-02-30',
  'updated<7D',
  'updated:7d',
  'type:bug or label:urgent sort:rank',
  'status:tod',
  '(type:bug or label:urgent',
];

/** What the doc shows of the command line, each with the query it passes. */
const COMMAND_LINE: ReadonlyMap<string, string> = new Map([
  ['--', ''],
  ['clara list -- -flaky', '-flaky'],
  ["clara list 'points>=3 -(type:bug)'", 'points>=3 -(type:bug)'],
]);

describe('docs/QUERY.md: the field reference', () => {
  it('holds the table written from QUERY_FIELDS, whole and in order', () => {
    expect(DOC).toContain(`\n\n${fieldTable()}\n\n`);
  });

  it.each(QUERY_FIELDS.map((info) => [info.name, fieldRow(info)]))(
    'has the row for %s',
    (_name, row) => {
      expect(prose).toContain(row);
    },
  );

  it.each(QUERY_FLAGS)('explains is:%s', (flag) => {
    expect(SPANS).toContain(`is:${flag}`);
  });

  it.each(QUERY_PRESENCE)('explains has: and no: for %s', (word) => {
    expect(SPANS).toContain(`has:${word}`);
    expect(SPANS).toContain(`no:${word}`);
  });

  it.each(QUERY_SORT_KEYS)('explains sort:%s', (key) => {
    expect(SPANS).toContain(`sort:${key}`);
  });

  it('states the limits the parser enforces', () => {
    expect(DOC).toContain(`${MAX_QUERY_LENGTH.toLocaleString('en-US')} characters long`);
    expect(DOC).toContain(`nested ${MAX_QUERY_DEPTH} deep`);
  });
});

describe('docs/QUERY.md: the examples', () => {
  it('opens with the four example lines of the brief', () => {
    expect(fenced('query').split('\n').slice(0, 4)).toEqual([
      'status:todo,in_progress assignee:agent:* -label:wontfix points>=3 sprint:active',
      'is:ready   is:blocked   is:stale   is:mine   has:deps   no:assignee',
      'epic:GEN-4 type:bug priority<=p1 updated<7d due<2026-12-01 text:"login form"',
      '(type:bug or label:urgent) sort:-priority,rank limit:20',
    ]);
  });

  it('shows no query the parser refuses, apart from the mistakes it names', () => {
    const named = new Set([...PIECES, ...MISTAKES]);
    const shown = [...SPANS, ...fenced('query').split('\n')]
      .filter((text) => !named.has(text))
      .map((text) => COMMAND_LINE.get(text) ?? text);
    expect(shown.length).toBeGreaterThan(50);
    expect(shown.filter((text) => !parseQuery(text).ok)).toEqual([]);
    for (const line of COMMAND_LINE.keys()) expect(SPANS).toContain(line);
  });

  it.each(PIECES)('uses %s as a piece of text, not as a query', (piece) => {
    expect(SPANS).toContain(piece);
  });

  it.each(MISTAKES)('shows %s as a mistake, and it is one', (text) => {
    expect(SPANS).toContain(text);
    expect(parseQuery(text).ok).toBe(false);
  });
});

describe('docs/QUERY.md: the error format', () => {
  it.each(['status:tod', '(type:bug or label:urgent'])(
    'prints what parseQuery gives for %s',
    (text) => {
      expect(fenced('json')).toContain(JSON.stringify(refused(text), null, 2));
    },
  );

  it('prints the message and the hint that mustParseQuery throws', () => {
    let thrown: unknown;
    try {
      mustParseQuery('status:tod');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ClaraError);
    const { message, hint } = thrown as ClaraError;
    expect(fenced('text')).toContain(`${message}\n${hint}`);
  });
});
