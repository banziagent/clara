import { describe, expect, it } from 'vitest';
import { parse as parseWithLibrary } from 'yaml';
import { ClaraError } from '../../../library/errors.js';
import {
  fastParseYamlMap,
  isPlainSafe,
  parseYamlMap,
  writeScalar,
  writeYamlMap,
} from '../../../library/format/yaml.js';

const LINE_SEPARATOR = String.fromCharCode(0x2028);
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
const NEXT_LINE = String.fromCharCode(0x85);

function parseError(text: string): ClaraError {
  try {
    parseYamlMap(text);
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error('expected parseYamlMap to throw');
}

describe('isPlainSafe', () => {
  it.each([
    'auth',
    'Add email sign-in',
    'agent:claude',
    'clara/gen-12-add-email-sign-in',
    '2026-11-16T18:02:11Z',
    '2026-12-01',
    'GEN-9',
    'v0.2.0',
    "the provider's key",
    'a, b',
    'ünïcode wörks',
    '_private',
    '5 apples',
  ])('writes %j without quotes', (text) => {
    expect(isPlainSafe(text)).toBe(true);
  });

  it.each([
    '',
    'null',
    'Null',
    'true',
    'FALSE',
    'yes',
    'No',
    'on',
    'off',
    'y',
    'n',
    'nan',
    'inf',
    '3',
    '0.5',
    '1e3',
    '0x1F',
    '1_000',
    '12:30',
    '1.2.3',
    '-1',
    '.5',
    '~',
    'a: b',
    'ends with colon:',
    'trailing space ',
    ' leading space',
    'has #hash',
    'tab\tinside',
    'two\nlines',
    '[list]',
    '{map}',
    '"quoted"',
    "'quoted'",
    '&anchor',
    '*alias',
    '!tag',
    '|',
    '>',
    '%directive',
    '@at',
    '`tick`',
    '---',
    'x'.repeat(241),
  ])('quotes %j', (text) => {
    expect(isPlainSafe(text)).toBe(false);
  });

  it('is stricter inside a list, where commas and colons have meaning', () => {
    expect(isPlainSafe('a, b', true)).toBe(false);
    expect(isPlainSafe('area:auth', true)).toBe(false);
    expect(isPlainSafe('good first issue', true)).toBe(true);
  });
});

describe('writeScalar', () => {
  it('writes each kind of value', () => {
    expect(writeScalar(null)).toBe('null');
    expect(writeScalar(true)).toBe('true');
    expect(writeScalar(false)).toBe('false');
    expect(writeScalar(3)).toBe('3');
    expect(writeScalar(0.5)).toBe('0.5');
    expect(writeScalar(-0)).toBe('0');
    expect(writeScalar(Number.NaN)).toBe('.nan');
    expect(writeScalar(Number.POSITIVE_INFINITY)).toBe('.inf');
    expect(writeScalar(Number.NEGATIVE_INFINITY)).toBe('-.inf');
    expect(writeScalar('plain text')).toBe('plain text');
    expect(writeScalar('3')).toBe('"3"');
    expect(writeScalar('say "hi"')).toBe('"say \\"hi\\""');
    expect(writeScalar('two\nlines')).toBe('"two\\nlines"');
  });

  it('escapes the characters that break lines or hide in files', () => {
    expect(writeScalar(`a${LINE_SEPARATOR}b`)).toBe('"a\\u2028b"');
    expect(writeScalar(`${BYTE_ORDER_MARK}a`)).toBe('"\\ufeffa"');
    expect(writeScalar(`a${NEXT_LINE}b`)).toBe('"a\\u0085b"');
    expect(writeScalar('a\u007fb')).toBe('"a\\u007fb"');
  });
});

describe('writeYamlMap', () => {
  it('writes scalars, lists and one level of nesting', () => {
    const text = writeYamlMap([
      ['id', 'GEN-12'],
      ['title', 'Fix: the thing'],
      ['points', 3],
      ['labels', ['auth', 'area:auth', 'a, b']],
      ['epic', undefined],
      ['empty', []],
      ['links', { relates: ['GEN-7'], duplicates: [] }],
      ['flag', true],
      ['nothing', null],
    ]);
    expect(text).toBe(
      [
        'id: GEN-12',
        'title: "Fix: the thing"',
        'points: 3',
        'labels: [auth, "area:auth", "a, b"]',
        'empty: []',
        'links:',
        '  relates: [GEN-7]',
        '  duplicates: []',
        'flag: true',
        'nothing: null',
        '',
      ].join('\n'),
    );
  });

  it('writes shapes it does not know as one line of JSON', () => {
    const text = writeYamlMap([
      ['customer', { name: 'Acme', contacts: [{ name: 'Ada', primary: true }], gone: undefined }],
      ['matrix', [[1, 2], ['a']]],
      ['empty_map', {}],
      ['odd keys', { 'has space': 1 }],
      ['yes', 'reserved word as a key'],
    ]);
    expect(text).toBe(
      [
        'customer: {"name": "Acme", "contacts": [{"name": "Ada", "primary": true}]}',
        'matrix: [[1, 2], ["a"]]',
        'empty_map: {}',
        '"odd keys": {"has space": 1}',
        '"yes": reserved word as a key',
        '',
      ].join('\n'),
    );
    expect(parseWithLibrary(text)).toEqual({
      customer: { name: 'Acme', contacts: [{ name: 'Ada', primary: true }] },
      matrix: [[1, 2], ['a']],
      empty_map: {},
      'odd keys': { 'has space': 1 },
      yes: 'reserved word as a key',
    });
  });

  it('never writes a word a YAML reader could take for a boolean as a bare nested key', () => {
    const text = writeYamlMap([['answers', { y: 1, n: 2 }]]);
    expect(text).toBe('answers: {"y": 1, "n": 2}\n');
    expect(parseWithLibrary(text)).toEqual({ answers: { y: 1, n: 2 } });
  });

  it('writes a value that is neither data nor text as null', () => {
    expect(writeYamlMap([['odd', { nested: { deep: () => 1 } }]])).toBe(
      'odd: {"nested": {"deep": null}}\n',
    );
  });

  it('writes nothing for no entries', () => {
    expect(writeYamlMap([])).toBe('');
  });
});

describe('the fast path', () => {
  it('reads what the writer writes', () => {
    const entries: [string, unknown][] = [
      ['id', 'GEN-12'],
      ['title', 'Fix: the thing'],
      ['points', 0.5],
      ['count', 12],
      ['labels', ['auth', 'area:auth', 'a, b', 'good first issue']],
      ['empty', []],
      ['links', { relates: ['GEN-7'], note: 'see "this"', count: 2, none: null }],
      ['flag', false],
      ['nothing', null],
      ['due', '2026-12-01'],
      ['created', '2026-11-16T18:02:11Z'],
    ];
    const text = writeYamlMap(entries);
    expect(fastParseYamlMap(text)).toEqual(Object.fromEntries(entries));
    expect(fastParseYamlMap(text)).toEqual(parseWithLibrary(text));
  });

  it('reads an empty block and a bare key', () => {
    expect(fastParseYamlMap('')).toEqual({});
    expect(fastParseYamlMap('assignee:\ntitle: x\n')).toEqual({ assignee: null, title: 'x' });
    expect(fastParseYamlMap('assignee:\n')).toEqual({ assignee: null });
  });

  it.each([
    ['a comment', 'title: x # note\n'],
    ['a comment line', '# note\ntitle: x\n'],
    ['a block list', 'labels:\n  - auth\n'],
    ['a list at the margin', 'labels:\n- auth\n'],
    ['a block scalar', 'title: |\n  text\n'],
    ['single quotes', "title: 'x'\n"],
    ['a quoted value that is not JSON', 'title: "a\\qb"\n'],
    ['a quoted value with a tail', 'title: "x" trailing\n'],
    ['a list with a tail', 'labels: [a] trailing\n'],
    ['a list without spaces', 'labels: [a,b]\n'],
    ['a padded list', 'labels: [ a ]\n'],
    ['a blank list', 'labels: [ ]\n'],
    ['a list with a trailing comma', 'labels: [a, ]\n'],
    ['a list with an empty item', 'labels: [a, , b]\n'],
    ['a list with an open quote', 'labels: ["a]\n'],
    ['a list with a quoted non-string', 'labels: ["a" b]\n'],
    ['a nested list', 'matrix: [[1]]\n'],
    ['a flow map', 'customer: {a: 1}\n'],
    ['a deeper block', 'links:\n  relates:\n    more: 1\n'],
    ['an indented value with nothing after it', 'links:\n  relates:\n'],
    ['a repeated key', 'title: a\ntitle: b\n'],
    ['a repeated inner key', 'links:\n  a: 1\n  a: 2\n'],
    ['a prototype key', '__proto__: x\n'],
    ['an inner prototype key', 'links:\n  constructor: x\n'],
    ['a reserved word as a key', 'yes: x\n'],
    ['a reserved word as an inner key', 'links:\n  no: x\n'],
    ['a quoted key', '"title": x\n'],
    ['a key with a space after the colon only', 'title: \n'],
    ['two spaces after the colon', 'title:  x\n'],
    ['a tab', 'title:\tx\n'],
    ['a trailing space', 'title: x \n'],
    ['a number with a leading zero', 'points: 007\n'],
    ['a signed number', 'points: +3\n'],
    ['an exponent', 'points: 1e3\n'],
    ['a document marker', '---\ntitle: x\n'],
    ['a line that is not a field', 'just words\n'],
    ['a blank line', 'title: x\n\nid: y\n'],
    ['an anchor', 'title: &a x\n'],
    ['a tilde', 'title: ~\n'],
  ])('steps aside for %s', (_name, text) => {
    expect(fastParseYamlMap(text)).toBeUndefined();
  });

  it('reads numbers only when there is one way to read them', () => {
    expect(fastParseYamlMap('a: 0\nb: -12\nc: 3.25\nd: 0.5\n')).toEqual({
      a: 0,
      b: -12,
      c: 3.25,
      d: 0.5,
    });
  });
});

describe('parseYamlMap', () => {
  it('reads hand-written YAML through the full parser', () => {
    const text = [
      '# a ticket written by hand',
      "title: 'Add sign-in'   # the short form",
      'labels:',
      '  - auth',
      '  - backend',
      'points: 3',
      'model: ~',
      'due: 2026-12-01',
      'created: 2026-11-16T18:02:11Z',
      'notes: |',
      '  first line',
      '  second line',
      '',
    ].join('\n');
    expect(parseYamlMap(text)).toEqual({
      title: 'Add sign-in',
      labels: ['auth', 'backend'],
      points: 3,
      model: null,
      due: '2026-12-01',
      created: '2026-11-16T18:02:11Z',
      notes: 'first line\nsecond line\n',
    });
  });

  it('reads an empty block as no fields', () => {
    expect(parseYamlMap('')).toEqual({});
    expect(parseYamlMap('\n# only a comment\n')).toEqual({});
  });

  it('refuses text that is not YAML', () => {
    const error = parseError('title: "unclosed\n');
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toContain('not valid YAML');
    expect(error.message).not.toContain('\n');
  });

  it('refuses a repeated key rather than guessing which one wins', () => {
    expect(parseError('title: a\ntitle: b\n').code).toBe('PARSE_ERROR');
  });

  it('refuses YAML that is not a map', () => {
    expect(parseError('- a\n- b\n').message).toContain('not a list of "key: value" lines');
    expect(parseError('just words\n').code).toBe('PARSE_ERROR');
  });

  it('refuses keys that could reach an object prototype, at any depth', () => {
    expect(parseError('__proto__: x\n').message).toContain('__proto__');
    expect(parseError('constructor: x\n').code).toBe('PARSE_ERROR');
    expect(parseError('custom:\n  deep:\n    __proto__: {polluted: true}\n').code).toBe(
      'PARSE_ERROR',
    );
    expect(parseError('custom: [{prototype: 1}]\n').code).toBe('PARSE_ERROR');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('refuses a document that expands without end', () => {
    const lines = ['a0: &a0 [x, x, x, x, x, x, x, x, x, x]'];
    for (let i = 1; i <= 8; i++) {
      const refs = Array.from({ length: 10 }, () => `*a${i - 1}`).join(', ');
      lines.push(`a${i}: &a${i} [${refs}]`);
    }
    expect(parseError(`${lines.join('\n')}\n`).code).toBe('PARSE_ERROR');
  });
});
