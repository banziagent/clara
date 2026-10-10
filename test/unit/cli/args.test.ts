import { describe, expect, it } from 'vitest';
import {
  convert,
  type Flag,
  flagName,
  flagsOf,
  type InputSchema,
  type Positional,
  placePositionals,
  shellWord,
  tokenize,
} from '../../../cli/args.js';
import { findCommand } from '../../../cli/commands.js';
import { commandFlags } from '../../../cli/flags.js';
import { parseCommand, splitGlobals } from '../../../cli/run.js';
import { ClaraError } from '../../../library/errors.js';
import { fc } from '../../helpers/property.js';

/** A schema with one field of every kind the command line knows. */
const SCHEMA: InputSchema = {
  properties: {
    title: { type: 'string', description: 'The title.' },
    priority: { type: 'string', enum: ['p0', 'p1', 'p2', 'p3'] },
    points: { anyOf: [{ type: 'number' }, { type: 'null' }] },
    limit: { type: 'integer' },
    labels: { type: 'array', items: { type: 'string' } },
    done: { type: 'array', items: { type: 'integer' } },
    archived: { type: 'boolean' },
    depends_on: { type: 'array', items: { type: 'string' } },
    sprint: { type: ['string', 'null'] },
    extra: {},
  },
  required: ['title'],
};
const FLAGS = flagsOf(SCHEMA, { priority: 'p', labels: 'l', title: 't', archived: 'a' });

const parse = (words: string[], flags: readonly Flag[] = FLAGS) => tokenize(words, flags, 'add');

/** The ClaraError a call throws, or a test failure when it throws nothing or something else. */
function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error('expected a ClaraError, but nothing was thrown');
}

function usageError(run: () => unknown, message: string, hint: string): void {
  const error = caught(run);
  expect(error.code).toBe('INVALID_INPUT');
  expect(error.kind).toBe('usage');
  expect(error.exitCode).toBe(2);
  expect(error.message).toBe(message);
  expect(error.hint).toBe(hint);
}

describe('flagsOf', () => {
  it('turns each input field into a flag, in schema order, with dashes for underscores', () => {
    expect(FLAGS.map((flag) => flag.name)).toEqual([
      'title',
      'priority',
      'points',
      'limit',
      'labels',
      'done',
      'archived',
      'depends-on',
      'sprint',
      'extra',
    ]);
    expect(FLAGS.find((flag) => flag.name === 'depends-on')?.key).toBe('depends_on');
    expect(flagName('wip_limits_in_progress')).toBe('wip-limits-in-progress');
  });

  it('reads the kind of each field, looking through anyOf and nullable type lists', () => {
    const by = new Map(FLAGS.map((flag) => [flag.key, flag]));
    expect(by.get('title')).toEqual({
      key: 'title',
      name: 'title',
      kind: 'text',
      nullable: false,
      required: true,
      short: 't',
      description: 'The title.',
    });
    expect(by.get('priority')).toMatchObject({ kind: 'text', choices: ['p0', 'p1', 'p2', 'p3'] });
    expect(by.get('points')).toMatchObject({ kind: 'number', nullable: true, required: false });
    expect(by.get('limit')).toMatchObject({ kind: 'integer', nullable: false });
    expect(by.get('labels')).toMatchObject({ kind: 'list' });
    expect(by.get('labels')?.item).toBeUndefined();
    expect(by.get('done')).toMatchObject({ kind: 'list', item: 'integer' });
    expect(by.get('archived')).toMatchObject({ kind: 'switch', short: 'a' });
    expect(by.get('sprint')).toMatchObject({ kind: 'text', nullable: true });
    expect(by.get('extra')).toMatchObject({ kind: 'json', nullable: false });
  });

  it('makes no flags from a schema without properties', () => {
    expect(flagsOf({})).toEqual([]);
  });
});

describe('tokenize', () => {
  it('takes the next word as the value of a flag', () => {
    expect(parse(['--title', 'Fix it'])).toEqual({ values: { title: 'Fix it' }, positionals: [] });
  });

  it('takes --x=y as the value of x, keeping any later equals signs', () => {
    expect(parse(['--title=a=b']).values).toEqual({ title: 'a=b' });
    expect(parse(['--title=']).values).toEqual({ title: '' });
  });

  it('takes a short flag with its value as the next word or attached', () => {
    expect(parse(['-p', 'p1']).values).toEqual({ priority: 'p1' });
    expect(parse(['-pp1']).values).toEqual({ priority: 'p1' });
    expect(parse(['-p=p1']).values).toEqual({ priority: 'p1' });
  });

  it('keeps an attached short value that has an equals sign in it whole', () => {
    expect(parse(['-ta=b']).values).toEqual({ title: 'a=b' });
    expect(parse(['-t=a=b']).values).toEqual({ title: 'a=b' });
    expect(parse(['--title=a=b']).values).toEqual({ title: 'a=b' });
  });

  it('reads a switch on its own as true, and --no-x as false', () => {
    expect(parse(['--archived']).values).toEqual({ archived: true });
    expect(parse(['-a']).values).toEqual({ archived: true });
    expect(parse(['--no-archived']).values).toEqual({ archived: false });
  });

  it('reads --x=value of a switch as true or false', () => {
    for (const word of ['true', 'yes', '1', 'TRUE', 'Yes']) {
      expect(parse([`--archived=${word}`]).values).toEqual({ archived: true });
    }
    for (const word of ['false', 'no', '0', 'False', 'NO']) {
      expect(parse([`--archived=${word}`]).values).toEqual({ archived: false });
    }
  });

  it('does not take the next word as the value of a switch', () => {
    expect(parse(['--archived', 'false'])).toEqual({
      values: { archived: true },
      positionals: ['false'],
    });
  });

  it('refuses a switch value that is not true or false', () => {
    usageError(
      () => parse(['--archived=maybe']),
      '--archived is true or false, not "maybe".',
      'Write --archived or --no-archived.',
    );
  });

  it('refuses a value given to --no-x', () => {
    usageError(
      () => parse(['--no-archived=true']),
      '--no-archived takes no value.',
      'Write --no-archived on its own.',
    );
  });

  it('only gives --no- forms to switches', () => {
    usageError(
      () => parse(['--no-title']),
      'Unknown flag --no-title for `clara add`.',
      'See `clara add --help` for its flags.',
    );
  });

  it('reads a negative number as the value of a number flag', () => {
    expect(parse(['--points', '-1']).values).toEqual({ points: -1 });
    expect(parse(['--points=-2.5']).values).toEqual({ points: -2.5 });
    expect(parse(['--limit', '-3']).values).toEqual({ limit: -3 });
  });

  it('takes a word that only looks like a short flag as the value of a text flag', () => {
    expect(parse(['--title', '-p']).values).toEqual({ title: '-p' });
    expect(parse(['--title', '-']).values).toEqual({ title: '-' });
  });

  it('reads negative numbers and a lone dash as positionals', () => {
    expect(parse(['-1', '-', '-2x'])).toEqual({ values: {}, positionals: ['-1', '-', '-2x'] });
  });

  it('refuses a number flag given something that is not a number', () => {
    usageError(
      () => parse(['--points', 'lots']),
      '--points takes a number, not "lots".',
      'Write a number, or none to clear it.',
    );
    usageError(
      () => parse(['--limit', '2.5']),
      '--limit takes a whole number, not "2.5".',
      'Write a number, such as 3.',
    );
    usageError(
      () => parse(['--limit', ' ']),
      '--limit takes a whole number, not " ".',
      'Write a number, such as 3.',
    );
    usageError(
      () => parse(['--limit=Infinity']),
      '--limit takes a whole number, not "Infinity".',
      'Write a number, such as 3.',
    );
  });

  // Regression (CLA-44): `Number()` read 0x10 as 16 and 1e1 as 10.
  it('takes numbers in plain digits only, and names the number another form meant', () => {
    usageError(
      () => parse(['--points', '0x10']),
      '--points takes a number, not "0x10".',
      'Write it in plain digits, as 16, or none to clear it.',
    );
    usageError(
      () => parse(['--limit', '1e1']),
      '--limit takes a whole number, not "1e1".',
      'Write it in plain digits, as 10.',
    );
    for (const form of ['+5', '.5', '5.', '0b11', '0o7', '1_000', '5 5', '--5']) {
      expect(() => parse([`--points=${form}`]), form).toThrow(ClaraError);
    }
    // A form whose number does not fit the flag gets the plain hint.
    usageError(
      () => parse(['--limit', '2.5e0']),
      '--limit takes a whole number, not "2.5e0".',
      'Write a number, such as 3.',
    );
    usageError(
      () => parse(['--limit', '1e400']),
      '--limit takes a whole number, not "1e400".',
      'Write a number, such as 3.',
    );
    // Spaces around the digits are dropped, as around a list's items; minus zero is zero.
    expect(parse(['--points', ' 5 ']).values).toEqual({ points: 5 });
    expect(parse(['--points', '007']).values).toEqual({ points: 7 });
    expect(Object.is(parse(['--points=-0']).values.points, 0)).toBe(true);
  });

  it('reads every plain decimal as its number, and nothing else as a number', () => {
    const points = FLAGS.find((flag) => flag.name === 'points') as Flag;
    const decimal = fc
      .tuple(
        fc.boolean(),
        fc.stringMatching(/^[0-9]{1,9}$/),
        fc.option(fc.stringMatching(/^[0-9]{1,6}$/), { nil: undefined }),
      )
      .map(
        ([minus, whole, part]) =>
          `${minus ? '-' : ''}${whole}${part === undefined ? '' : `.${part}`}`,
      );
    fc.assert(
      fc.property(decimal, (text) => {
        expect(convert(points, text)).toBe(Number(text) === 0 ? 0 : Number(text));
      }),
    );
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), (text) => {
        let value: unknown;
        try {
          value = convert(points, text);
        } catch (error) {
          expect(error).toBeInstanceOf(ClaraError);
          return;
        }
        // Anything taken is none, or a plain decimal between spaces.
        if (value !== null) expect(text.trim()).toMatch(/^-?[0-9]+(\.[0-9]+)?$/);
        else expect(text).toBe('none');
      }),
    );
  });

  it('reads none as null for a field that can be cleared, and as text otherwise', () => {
    expect(parse(['--points', 'none']).values).toEqual({ points: null });
    expect(parse(['--sprint', 'none']).values).toEqual({ sprint: null });
    expect(parse(['--title', 'none']).values).toEqual({ title: 'none' });
  });

  it('splits a list on commas, trims each item and drops empty ones', () => {
    expect(parse(['--labels', ' a, b ,,c,']).values).toEqual({ labels: ['a', 'b', 'c'] });
    expect(parse(['--labels=']).values).toEqual({ labels: [] });
  });

  it('adds up the items of a list flag given more than once', () => {
    expect(parse(['-l', 'a,b', '--labels', 'c', '--labels=d']).values).toEqual({
      labels: ['a', 'b', 'c', 'd'],
    });
    expect(parse(['--depends-on', '1', '--depends-on', '2']).values).toEqual({
      depends_on: ['1', '2'],
    });
  });

  it('keeps the last value of a flag that is not a list and was given more than once', () => {
    expect(parse(['--title', 'one', '--title', 'two']).values).toEqual({ title: 'two' });
    expect(parse(['--archived', '--no-archived']).values).toEqual({ archived: false });
  });

  it('converts each item of a list of whole numbers, naming the flag when one is wrong', () => {
    expect(parse(['--done', '1,2', '--done', '3']).values).toEqual({ done: [1, 2, 3] });
    usageError(
      () => parse(['--done', '1,x']),
      '--done takes a whole number, not "x".',
      'Write a number, such as 3.',
    );
  });

  it('parses a field of no known type as JSON, or keeps the text when it is not JSON', () => {
    expect(parse(['--extra', '{"a":[1,2]}']).values).toEqual({ extra: { a: [1, 2] } });
    expect(parse(['--extra', '42']).values).toEqual({ extra: 42 });
    expect(parse(['--extra', 'not json']).values).toEqual({ extra: 'not json' });
  });

  it('refuses a value outside the choices, suggesting the nearest', () => {
    usageError(
      () => parse(['--priority', 'p5']),
      '--priority cannot be "p5".',
      'Did you mean p0? It takes one of: p0, p1, p2, p3.',
    );
    usageError(
      () => parse(['-p', 'urgent']),
      '--priority cannot be "urgent".',
      'It takes one of: p0, p1, p2, p3.',
    );
  });

  it('takes everything after -- as positionals, flags included', () => {
    expect(parse(['a', '--title', 'x', '--', '--points', '3', '--', '-p'])).toEqual({
      values: { title: 'x' },
      positionals: ['a', '--points', '3', '--', '-p'],
    });
  });

  it('lets flags and positionals come in any order', () => {
    expect(parse(['Fix', '-p', 'p1', 'the', '--archived', 'bug'])).toEqual({
      values: { priority: 'p1', archived: true },
      positionals: ['Fix', 'the', 'bug'],
    });
  });

  it('says a flag at the end needs a value, listing the choices when it has them', () => {
    usageError(() => parse(['--title']), '--title needs a value.', 'Write --title <value>.');
    usageError(
      () => parse(['--priority']),
      '--priority needs a value.',
      'It takes one of: p0, p1, p2, p3.',
    );
  });

  it('says a flag followed by -- or another long flag needs a value', () => {
    usageError(() => parse(['--title', '--']), '--title needs a value.', 'Write --title <value>.');
    usageError(
      () => parse(['--title', '--archived']),
      '--title needs a value.',
      'Write --title <value>.',
    );
  });

  it('suggests the nearest flag for an unknown long flag', () => {
    usageError(
      () => parse(['--prority', 'p1']),
      'Unknown flag --prority for `clara add`.',
      'Did you mean --priority? See `clara add --help`.',
    );
    usageError(
      () => parse(['--labls=x']),
      'Unknown flag --labls for `clara add`.',
      'Did you mean --labels? See `clara add --help`.',
    );
  });

  it('points at help for an unknown flag that is near nothing', () => {
    usageError(
      () => parse(['--zzzzzzzz']),
      'Unknown flag --zzzzzzzz for `clara add`.',
      'See `clara add --help` for its flags.',
    );
    usageError(
      () => parse(['-z']),
      'Unknown flag -z for `clara add`.',
      'See `clara add --help` for its flags.',
    );
  });

  it('reads the real flags of a command from the registry', () => {
    const spec = findCommand('add');
    if (spec === undefined) throw new Error('no add command');
    const parsed = tokenize(
      ['Fix', 'the', 'test', '-t', 'bug', '-p', 'p1', '-l', 'ci,tests', '--points', '2'],
      commandFlags(spec),
      'add',
    );
    expect(parsed).toEqual({
      values: { type: 'bug', priority: 'p1', labels: ['ci', 'tests'], points: 2 },
      positionals: ['Fix', 'the', 'test'],
    });
  });

  it('only ever throws a ClaraError, and only sets the keys of its flags', () => {
    const word = fc.oneof(
      fc.string({ maxLength: 12 }),
      fc.constantFrom(
        '--',
        '-',
        '--title',
        '--title=x',
        '-t',
        '-tx',
        '-p',
        'p1',
        '--points',
        '-1',
        'none',
        '--no-archived',
        '--archived=yes',
        '--labels',
        'a,b',
        '--done',
        '1,2',
        '--extra',
        '{"a":1}',
        '--no-',
        '--=x',
        '-=',
      ),
    );
    const keys = new Set(FLAGS.map((flag) => flag.key));
    fc.assert(
      fc.property(fc.array(word, { maxLength: 8 }), (words) => {
        let parsed: ReturnType<typeof parse>;
        try {
          parsed = parse(words);
        } catch (error) {
          expect(error).toBeInstanceOf(ClaraError);
          expect((error as ClaraError).code).toBe('INVALID_INPUT');
          return;
        }
        for (const key of Object.keys(parsed.values)) expect(keys.has(key)).toBe(true);
        expect(parsed.positionals.length).toBeLessThanOrEqual(words.length);
      }),
    );
  });

  it('reads --title=<anything> back exactly', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(parse([`--title=${text}`]).values).toEqual({ title: text });
      }),
    );
  });
});

describe('a query that leaves tickets out (CLA-32)', () => {
  const query = (words: string[], flags: readonly Flag[] = []) =>
    tokenize(words, flags, 'list', { query: true });

  it('reads a word shaped like a left-out term as part of the query', () => {
    const words = [
      '-status:done',
      '-Label=auth',
      '-created<7d',
      '-created>=2026-01-01',
      '-status!=done',
      '-_x:y',
      '-(type:bug',
      '-"login form"',
    ];
    expect(query(words)).toEqual({ values: {}, positionals: words });
  });

  it('reads the same words as flags for a command that takes no query', () => {
    usageError(
      () => parse(['-status:done']),
      'Unknown flag -s for `clara add`.',
      'Did you mean --sprint? See `clara add --help`.',
    );
  });

  it('gives the command its own short flags first', () => {
    expect(query(['-ta=b', '-pp1'], FLAGS).values).toEqual({ title: 'a=b', priority: 'p1' });
    expect(query(['-x:y'], FLAGS).positionals).toEqual(['-x:y']);
  });

  it('still reads a bare minus word as a flag, and says how to search for it', () => {
    usageError(
      () => query(['-flaky']),
      'Unknown flag -f for `clara list`.',
      'To leave out tickets with a word, put the query after --, as in `clara list -- -flaky`. See `clara list --help` for its flags.',
    );
    expect(query(['--', '-flaky']).positionals).toEqual(['-flaky']);
  });

  it('reaches the query of list, board and view save through the registry', () => {
    const spec = (name: string) => findCommand(name) ?? expect.fail(`no command ${name}`);
    expect(parseCommand(spec('list'), ['-status:done', 'label:m2', '--view', 'mine'])).toEqual(
      expect.objectContaining({ view: 'mine' }),
    );
    for (const name of ['list', 'board']) {
      expect(JSON.stringify(parseCommand(spec(name), ['-status:done', 'label:m2']))).toContain(
        '-status:done',
      );
    }
    expect(JSON.stringify(parseCommand(spec('view save'), ['open', '-status:done']))).toContain(
      '-status:done',
    );
    usageError(
      () => parseCommand(spec('add'), ['Title', '-status:done']),
      'Unknown flag -s for `clara add`.',
      // The word would be part of the title, so the hint also says how to keep it there (CLA-41).
      'Did you mean --status? Or, if -status:done is text, put -- before it, since every word after -- is text: `clara add Title -- -status:done`.',
    );
  });

  it('keeps every left-out field term whole and in order', () => {
    const name = fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,10}$/u);
    const op = fc.constantFrom(':', '=', '<', '>', '<=', '>=', '!=');
    const term = fc
      .tuple(name, op, fc.string({ maxLength: 10 }))
      .map(([field, operator, value]) => `-${field}${operator}${value}`);
    fc.assert(
      fc.property(
        fc.array(fc.oneof(term, fc.constantFrom('is:open', 'sign')), { maxLength: 6 }),
        (words) => {
          expect(query(words)).toEqual({ values: {}, positionals: words });
        },
      ),
    );
  });
});

describe('convert', () => {
  it('keeps each acceptance criterion whole, commas and all, and splits other lists', () => {
    const flags = flagsOf({
      properties: {
        criteria: { type: 'array', items: { type: 'string' } },
        labels: { type: 'array', items: { type: 'string' } },
      },
    });
    const by = new Map(flags.map((flag) => [flag.key, flag]));
    expect(by.get('criteria')?.whole).toBe(true);
    expect(by.get('labels')?.whole).toBeUndefined();
    const words = ['--criteria', 'Works offline, and on a slow link', '--criteria', ' Has a test '];
    expect(tokenize([...words, '--labels', 'ci,tests'], flags, 'add').values).toEqual({
      criteria: ['Works offline, and on a slow link', 'Has a test'],
      labels: ['ci', 'tests'],
    });
    expect(convert(by.get('criteria') as Flag, '  ')).toEqual([]);
  });

  it('names the field with the label it is given', () => {
    const flag = FLAGS.find((candidate) => candidate.key === 'limit') as Flag;
    usageError(
      () => convert(flag, 'x', '<limit>'),
      '<limit> takes a whole number, not "x".',
      'Write a number, such as 3.',
    );
  });
});

describe('a flag inside free text (CLA-38)', () => {
  /** Reads a command line as `clara` does: global flags first, then the command's words. */
  const read = (line: string[]) => {
    const { rest, taken } = splitGlobals(line);
    const [name, ...words] = rest;
    const spec = findCommand(name as string);
    if (spec === undefined) throw new Error(`no command ${name}`);
    return parseCommand(
      spec,
      words,
      taken.map((flag) => ({ ...flag, at: flag.at - 1 })).filter((flag) => flag.at > 0),
    );
  };
  const inside = (word: string, key: string) => [
    `${word} is inside the words of <${key}>, so it could be a flag or part of the text.`,
    `Quote the text to keep ${word} in it, or put ${word} after the text.`,
  ];

  it('refuses a global flag with words of the text on both sides', () => {
    for (const [line, word] of [
      ['comment 1 Run the tests with -q and see'.split(' '), '-q'],
      ['comment 1 Then --json to see'.split(' '), '--json'],
      ['comment 1 Signed off by --as agent:bot reviewer'.split(' '), '--as'],
      ['comment 1 Moved logs to -C /tmp/other folder'.split(' '), '-C'],
      ['add Fix --color handling'.split(' '), '--color'],
      ['block 2 Waiting on --help from design --question When'.split(' '), '--help'],
    ] as const) {
      const [key] = (findCommand(line[0] as string)?.args ?? []).filter((arg) => arg.rest);
      usageError(() => read([...line]), ...(inside(word, key?.key as string) as [string, string]));
    }
  });

  it("refuses a command's own flag there too, and says which", () => {
    usageError(
      () => read(['block', '2', 'Waiting', 'on', '--question', 'from', 'design']),
      ...(inside('--question', 'reason') as [string, string]),
    );
    usageError(
      () => read(['add', 'Fix', '-p', 'p1', 'login']),
      ...(inside('-p', 'title') as [string, string]),
    );
  });

  it('takes a flag before or after the text as a flag, and a quoted text whole', () => {
    expect(read(['comment', '1', 'Looks', 'good', '--as', 'agent:bot'])).toEqual({
      id: '1',
      text: 'Looks good',
    });
    expect(read(['comment', '--as', 'agent:bot', '1', 'Looks', 'good'])).toEqual({
      id: '1',
      text: 'Looks good',
    });
    expect(read(['comment', '1', '-q', 'Looks', 'good'])).toEqual({ id: '1', text: 'Looks good' });
    expect(read(['comment', '1', 'Run with -q and --json to see'])).toEqual({
      id: '1',
      text: 'Run with -q and --json to see',
    });
    expect(read(['add', '-p', 'p1', 'Fix', 'login', '-l', 'auth'])).toEqual({
      priority: 'p1',
      title: 'Fix login',
      labels: ['auth'],
    });
    expect(read(['comment', '1', '--', 'Run', 'with', '-q'])).toEqual({
      id: '1',
      text: 'Run with -q',
    });
  });

  it('takes flags among the words of a query as flags', () => {
    expect(read(['list', 'status:todo', '--json', 'type:bug'])).toEqual({
      query: 'status:todo type:bug',
    });
    expect(read(['list', 'status:todo', '--archived', 'type:bug'])).toEqual({
      archived: true,
      query: 'status:todo type:bug',
    });
  });
});

// Regression (CLA-41): `clara add "--help is broken"` said "Unknown flag --help is broken", and
// nothing said that `--` keeps a word that starts with a dash as text.
describe('text that starts with a dash (CLA-41)', () => {
  const read = (line: string[]) => {
    const [name, ...words] = line;
    const spec = findCommand(name as string);
    if (spec === undefined) throw new Error(`no command ${name}`);
    return parseCommand(spec, words);
  };
  const tip = (example: string) =>
    `If it is text, put -- before it, since every word after -- is text: \`${example}\`.`;

  it('says a spaced word is text read as a flag, and shows the command with --', () => {
    usageError(
      () => read(['add', '--help is broken']),
      '"--help is broken" starts with a dash, so it reads as a flag, and `clara add` has no such flag.',
      tip('clara add -- "--help is broken"'),
    );
    usageError(
      () => read(['add', '-x flag missing']),
      '"-x flag missing" starts with a dash, so it reads as a flag, and `clara add` has no such flag.',
      tip('clara add -- "-x flag missing"'),
    );
    usageError(
      () => read(['comment', '1', '--dry-run does nothing']),
      '"--dry-run does nothing" starts with a dash, so it reads as a flag, and `clara comment` has no such flag.',
      tip('clara comment 1 -- "--dry-run does nothing"'),
    );
  });

  it('keeps the words around it, and the flags before it, in the example', () => {
    usageError(
      () => read(['add', '---']),
      'Unknown flag --- for `clara add`.',
      tip('clara add -- ---'),
    );
    usageError(
      () => read(['add', '-p', 'p1', '-x', 'flag', 'missing']),
      'Unknown flag -x for `clara add`.',
      tip('clara add -p p1 -- -x flag missing'),
    );
    usageError(
      () => read(['comment', '1', 'Run', '--dry-run', 'now']),
      'Unknown flag --dry-run for `clara comment`.',
      tip('clara comment 1 Run -- --dry-run now'),
    );
    // A flag with a value after "=" is still a flag mistyped, so its spaces do not make it text.
    usageError(
      () => read(['add', 'Fix', '--titel=Send links']),
      'Unknown flag --titel for `clara add`.',
      'Did you mean --title? Or, if --titel=Send links is text, put -- before it, since every word after -- is text: `clara add Fix -- "--titel=Send links"`.',
    );
  });

  it('offers -- only where the word would be text', () => {
    // Before the id, -- would make the word the id.
    usageError(
      () => read(['comment', '--oops', '1', 'Looks', 'good']),
      'Unknown flag --oops for `clara comment`.',
      'See `clara comment --help` for its flags.',
    );
    // A command with no text has nothing to keep it in.
    usageError(
      () => read(['show', '--zz', '1']),
      'Unknown flag --zz for `clara show`.',
      'See `clara show --help` for its flags.',
    );
    // A query is not text; its own hint is about leaving tickets out.
    usageError(
      () => read(['list', '--wat']),
      'Unknown flag --wat for `clara list`.',
      'See `clara list --help` for its flags.',
    );
  });

  it('describes the change instead of spelling out a long command', () => {
    const long = `--${'x'.repeat(120)}`;
    usageError(
      () => read(['add', long]),
      `Unknown flag ${long} for \`clara add\`.`,
      'If it is text, put -- before it, since every word after -- is text.',
    );
  });

  it('gives an example that, read back, is the same words', () => {
    for (const words of [
      ['add', '--help is broken'],
      ['add', `-it's $HOME`],
      ['comment', '1', '-"quoted" `ticks` \\ back!'],
    ]) {
      const hint = caught(() => read(words)).hint ?? '';
      expect(hint.endsWith('`.')).toBe(true);
      const example = hint.slice(hint.indexOf('`clara ') + 1, -2);
      const [, name, ...rest] = unshell(example);
      expect([name, ...rest.filter((word) => word !== '--')]).toEqual(words);
      // And run, it keeps the word as the text.
      expect(Object.values(read([name as string, ...rest]))).toContain(words.at(-1));
    }
  });
});

/** Splits a command line as a POSIX shell does, for bare, double- and single-quoted words. */
function unshell(line: string): string[] {
  const words: string[] = [];
  let i = 0;
  while (i < line.length) {
    while (line[i] === ' ') i += 1;
    if (i >= line.length) break;
    let word = '';
    while (i < line.length && line[i] !== ' ') {
      const c = line[i] as string;
      if (c === "'") {
        const end = line.indexOf("'", i + 1);
        word += line.slice(i + 1, end);
        i = end + 1;
      } else if (c === '"') {
        i += 1;
        while (line[i] !== '"') {
          if (line[i] === '\\' && '"$`\\'.includes(line[i + 1] as string)) i += 1;
          word += line[i];
          i += 1;
        }
        i += 1;
      } else if (c === '\\') {
        word += line[i + 1];
        i += 2;
      } else {
        word += c;
        i += 1;
      }
    }
    words.push(word);
  }
  return words;
}

describe('shellWord', () => {
  it('leaves a safe word bare, and quotes the rest', () => {
    expect(shellWord('--')).toBe('--');
    expect(shellWord('WEB-12')).toBe('WEB-12');
    expect(shellWord('two words')).toBe('"two words"');
    expect(shellWord('')).toBe('""');
    expect(shellWord('$HOME')).toBe("'$HOME'");
    expect(shellWord("it's $5")).toBe(`'it'\\''s $5'`);
  });

  it('gives a word a shell reads back as the same text', () => {
    fc.assert(
      fc.property(
        fc.string({
          unit: fc.constantFrom('a', ' ', '-', "'", '"', '$', '`', '\\', '!', '=', '*'),
        }),
        (word) => {
          expect(unshell(shellWord(word))).toEqual([word]);
        },
      ),
    );
  });
});

describe('placePositionals', () => {
  const args: Positional[] = [{ key: 'id' }, { key: 'to' }];
  const flags = flagsOf({
    properties: {
      id: { type: 'string' },
      to: { type: 'string', enum: ['todo', 'done'] },
      limit: { type: 'integer' },
    },
  });
  const place = (positionals: string[], values: Record<string, unknown> = {}, list = args) =>
    placePositionals({ values, positionals }, list, flags, 'move', 'clara move <id> <to>');

  it('places positionals into the fields of the argument list, in order', () => {
    expect(place(['12', 'done'])).toEqual({ id: '12', to: 'done' });
  });

  it('keeps the values of flags alongside the positionals', () => {
    expect(place(['12', 'todo'], { limit: 3 })).toEqual({ limit: 3, id: '12', to: 'todo' });
  });

  it('accepts a field given as a flag in place of its positional', () => {
    expect(place([], { id: '12', to: 'todo' })).toEqual({ id: '12', to: 'todo' });
    expect(place(['12'], { to: 'todo' })).toEqual({ id: '12', to: 'todo' });
  });

  it('converts a positional by the type of its field, naming it <field>', () => {
    usageError(
      () => place(['12', 'dnoe']),
      '<to> cannot be "dnoe".',
      'Did you mean done? It takes one of: todo, done.',
    );
    const rank = flagsOf({ properties: { count: { type: 'integer' } } });
    expect(
      placePositionals({ values: {}, positionals: ['7'] }, [{ key: 'count' }], rank, 'x', 's'),
    ).toEqual({ count: 7 });
  });

  it('keeps a positional with no matching flag as text', () => {
    expect(
      placePositionals({ values: {}, positionals: ['bash'] }, [{ key: 'shell' }], [], 'c', 's'),
    ).toEqual({ shell: 'bash' });
  });

  it('joins every remaining word for a rest positional', () => {
    const rest: Positional[] = [{ key: 'id' }, { key: 'note', rest: true, optional: true }];
    expect(place(['12', 'Out', 'of', 'time'], {}, rest)).toEqual({
      id: '12',
      note: 'Out of time',
    });
    expect(place(['12'], {}, rest)).toEqual({ id: '12' });
  });

  it('refuses a field given both as a positional and as a flag', () => {
    usageError(
      () => place(['12', 'done'], { id: '13' }),
      '<id> was given twice: as "12" and as --id.',
      'Give it once. Usage: clara move <id> <to>',
    );
    usageError(
      () =>
        placePositionals(
          { values: { depends_on: ['1'] }, positionals: ['2'] },
          [{ key: 'depends_on' }],
          [],
          'x',
          'clara x <depends-on>',
        ),
      '<depends-on> was given twice: as "2" and as --depends-on.',
      'Give it once. Usage: clara x <depends-on>',
    );
  });

  it('refuses words left over after the last positional', () => {
    usageError(
      () => place(['12', 'done', 'and', 'more']),
      '`clara move` does not take "and more".',
      'Usage: clara move <id> <to>. Quote text that has spaces in it.',
    );
  });

  it('says which positional is missing', () => {
    usageError(() => place(['12']), '`clara move` needs <to>.', 'Usage: clara move <id> <to>');
    usageError(() => place([]), '`clara move` needs <id>.', 'Usage: clara move <id> <to>');
  });

  it('lets an optional positional be left out', () => {
    const optional: Positional[] = [{ key: 'id', optional: true }];
    expect(place([], {}, optional)).toEqual({});
  });

  // Regression: `clara block 12 "why"` without --question reached the operation, which said
  // "question: Invalid input: expected string, received undefined".
  it('names a required flag that was left out, as it is typed, before anything runs', () => {
    const spec = findCommand('block');
    if (spec === undefined) throw new Error('no block command');
    usageError(
      () => parseCommand(spec, ['12', 'The expiry is not decided']),
      '`clara block` needs --question.',
      'Usage: clara block <id> <reason...> --question <text>',
    );
    expect(parseCommand(spec, ['12', 'Why', '--question', 'How long?'])).toEqual({
      id: '12',
      reason: 'Why',
      question: 'How long?',
    });
  });
});
