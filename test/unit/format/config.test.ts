import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import {
  parseConfig,
  parseView,
  serializeConfig,
  serializeView,
  unknownSetting,
  unknownSettings,
} from '../../../library/format/config.js';
import { defaultConfig } from '../../../library/model/defaults.js';
import { FORMAT_VERSION } from '../../../library/version.js';
import { fixture } from '../../helpers/fixtures.js';
import { fc } from '../../helpers/property.js';

function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error('expected a ClaraError');
}

const smallest = JSON.stringify({ version: FORMAT_VERSION, key: 'GEN', name: 'Genesis' });

describe('config.json', () => {
  it('reads the config from the specification', () => {
    const config = parseConfig(fixture('format/config.json'));
    expect(config.key).toBe('GEN');
    expect(config.people).toEqual(['sherwin', 'bharat']);
    expect(config.review).toEqual({ mode: 'human', reviewer: null });
    expect(config.checks).toEqual([
      { name: 'test', run: 'npm test', timeout_s: 600 },
      { name: 'lint', run: 'npm run lint', timeout_s: 120 },
    ]);
    expect(config.conductor.setup).toEqual(['npm ci']);
    expect(config.routing).toEqual([
      { when: 'label:docs or type:chore', agent: 'claude', model: 'haiku' },
      { when: 'points>=8', agent: 'claude', model: 'opus' },
      { agent: 'claude' },
    ]);
    expect(config.wip_limits).toEqual({ in_progress: 5 });
    expect(config.notify[0]?.webhook).toBe('env:CLARA_WEBHOOK_URL');
    expect('extra' in config).toBe(false);
  });

  it('writes it back without changing a byte', () => {
    const golden = fixture('format/config.json');
    expect(serializeConfig(parseConfig(golden))).toBe(golden);
  });

  it('turns the three required settings into a complete config', () => {
    expect(parseConfig(smallest)).toEqual(defaultConfig('GEN', 'Genesis'));
  });

  it('writes every section, so a person can see what there is to change', () => {
    const text = serializeConfig(defaultConfig('GEN', 'Genesis', ['sherwin']));
    expect(Object.keys(JSON.parse(text))).toEqual([
      'version',
      'key',
      'name',
      'people',
      'review',
      'checks',
      'conductor',
      'routing',
      'router',
      'wip_limits',
      'stale_after_minutes',
      'git',
      'notify',
      'automations',
      'routines',
    ]);
    expect(text.endsWith('}\n')).toBe(true);
    expect(parseConfig(text)).toEqual(defaultConfig('GEN', 'Genesis', ['sherwin']));
  });

  it('gives the same bytes however the file was ordered', () => {
    const golden = fixture('format/config.json');
    const reversed = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(reversed);
      if (typeof value !== 'object' || value === null) return value;
      return Object.fromEntries(
        Object.entries(value)
          .reverse()
          .map(([key, inner]) => [key, reversed(inner)]),
      );
    };
    const shuffled = JSON.stringify(reversed(JSON.parse(golden)));
    expect(serializeConfig(parseConfig(shuffled))).toBe(golden);
  });

  it('writes WIP limits in the order of the board columns', () => {
    const config = parseConfig(
      JSON.stringify({
        version: 1,
        key: 'GEN',
        name: 'Genesis',
        wip_limits: { in_review: 2, todo: 9, in_progress: 4 },
      }),
    );
    expect(Object.keys(JSON.parse(serializeConfig(config)).wip_limits)).toEqual([
      'todo',
      'in_progress',
      'in_review',
    ]);
  });

  it('keeps settings it does not know, at the top and inside a section', () => {
    const text = JSON.stringify({
      version: 1,
      key: 'GEN',
      name: 'Genesis',
      theme: { accent: 'teal' },
      review: { mode: 'gates', quorum: 2 },
      checks: [{ name: 'test', run: 'npm test', retries: 1 }],
    });
    const config = parseConfig(text);
    expect(config.extra).toEqual({ theme: { accent: 'teal' } });
    const written = JSON.parse(serializeConfig(config));
    expect(written.theme).toEqual({ accent: 'teal' });
    expect(written.review).toEqual({ mode: 'gates', reviewer: null, quorum: 2 });
    expect(written.checks).toEqual([{ name: 'test', run: 'npm test', timeout_s: 600, retries: 1 }]);
    expect(Object.keys(written).at(-1)).toBe('theme');
    expect(serializeConfig(parseConfig(serializeConfig(config)))).toBe(serializeConfig(config));
  });

  it('reads a file saved with a byte-order mark and Windows line endings', () => {
    const text = String.fromCharCode(0xfeff) + smallest.replace(/,/g, ',\r\n');
    expect(parseConfig(text).key).toBe('GEN');
  });

  it('refuses a board written by a newer Clara before reading anything else', () => {
    const error = caught(() =>
      parseConfig(JSON.stringify({ version: FORMAT_VERSION + 1, key: 'not even valid' })),
    );
    expect(error.code).toBe('UNSUPPORTED_VERSION');
    expect(error.hint).toContain('Upgrade Clara');
  });

  it('refuses text that is not JSON, or not an object', () => {
    const broken = caught(() => parseConfig('{"version": 1,}'));
    expect(broken.code).toBe('PARSE_ERROR');
    expect(broken.message).toContain('config.json is not valid JSON');
    expect(caught(() => parseConfig('[1, 2]')).message).toBe('config.json must be a JSON object.');
    expect(caught(() => parseConfig('null')).code).toBe('PARSE_ERROR');
    expect(caught(() => parseConfig('')).code).toBe('PARSE_ERROR');
  });

  it('names the settings that are wrong', () => {
    const error = caught(() =>
      parseConfig(
        JSON.stringify({ version: 1, key: 'gen', name: 'Genesis', conductor: { max_parallel: 0 } }),
      ),
    );
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toContain('key:');
    expect(error.message).toContain('conductor.max_parallel:');
  });

  it('drops keys that could reach an object prototype', () => {
    const config = parseConfig(
      '{"version": 1, "key": "GEN", "name": "Genesis", "__proto__": {"polluted": true}, "constructor": 1}',
    );
    expect('extra' in config).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('setting names (CLA-39)', () => {
  /** The dotted name of every value in a JSON tree, down into lists. */
  function leaves(value: unknown, path: string[] = []): string[][] {
    if (Array.isArray(value)) return value.flatMap((item, i) => leaves(item, [...path, `${i}`]));
    if (value !== null && typeof value === 'object') {
      return Object.entries(value).flatMap(([key, item]) => leaves(item, [...path, key]));
    }
    return [path];
  }
  const SPEC = JSON.parse(fixture('format/config.json'));
  const KNOWN = leaves(SPEC);

  it("knows every setting in the specification's config, down to the items of its lists", () => {
    expect(KNOWN.length).toBeGreaterThan(30);
    for (const parts of KNOWN) expect(unknownSetting(parts), parts.join('.')).toBeUndefined();
    // And the sections and lists themselves, which take a JSON value whole.
    for (const name of ['review', 'checks', 'checks.1', 'conductor.setup', 'wip_limits']) {
      expect(unknownSetting(name.split('.')), name).toBeUndefined();
    }
    expect(unknownSettings(parseConfig(fixture('format/config.json')))).toEqual([]);
    expect(unknownSettings(defaultConfig('GEN', 'Genesis', []))).toEqual([]);
  });

  it('names the first part Clara does not know, and the setting it was likely meant to be', () => {
    const cases: Array<[string, ReturnType<typeof unknownSetting>]> = [
      ['revew.mode', { name: 'revew', meant: 'review.mode' }],
      ['review.mod', { name: 'review.mod', meant: 'review.mode' }],
      ['revew.mod', { name: 'revew', meant: 'review.mode' }],
      ['stale_after_minute', { name: 'stale_after_minute', meant: 'stale_after_minutes' }],
      ['wip_limit.in_progress', { name: 'wip_limit', meant: 'wip_limits.in_progress' }],
      ['wip_limits.in_progres', { name: 'wip_limits.in_progres', meant: 'wip_limits.in_progress' }],
      ['checks.0.timout_s', { name: 'checks.0.timout_s', meant: 'checks.0.timeout_s' }],
      [
        'automations.epic_autodone',
        {
          name: 'automations.epic_autodone',
          meant: 'automations.epic_auto_done',
        },
      ],
      ['theme.accent', { name: 'theme' }],
      ['review.quorum', { name: 'review.quorum' }],
      ['checks.first.run', { name: 'checks.first', list: 'checks' }],
      ['conductor.setup.-1', { name: 'conductor.setup.-1', list: 'conductor.setup' }],
      // Past a single value the schema refuses the value, with its own message.
      ['review.mode.strict', undefined],
      ['people.0.name', undefined],
    ];
    for (const [name, expected] of cases) {
      expect(unknownSetting(name.split('.')), name).toEqual(expected);
    }
  });

  it('only ever suggests a setting that exists', () => {
    const edit = fc.record({
      parts: fc.constantFrom(...KNOWN.filter((parts) => parts.length > 0)),
      at: fc.nat(),
      char: fc.constantFrom('', 'a', 'e', 's', '_', 'x'),
      cut: fc.nat({ max: 2 }),
    });
    fc.assert(
      fc.property(edit, ({ parts, at, char, cut }) => {
        const index = at % parts.length;
        const part = parts[index] as string;
        const where = at % (part.length + 1);
        const typed = [...parts];
        typed[index] = part.slice(0, where) + char + part.slice(where + cut);
        const found = unknownSetting(typed);
        if (found?.meant !== undefined) {
          expect(unknownSetting(found.meant.split('.')), found.meant).toBeUndefined();
          expect(found.meant.split('.').length).toBe(typed.length);
        }
      }),
    );
  });

  it('lists the keys a file holds that Clara does not know, at the top, in sections and in lists', () => {
    const text = JSON.stringify({
      ...SPEC,
      revew: { mode: 'gates' },
      review: { ...SPEC.review, mod: 'agent' },
      checks: [{ ...SPEC.checks[0] }, { ...SPEC.checks[1], timout_s: 60 }],
      stale_after_minute: 5,
    });
    expect(unknownSettings(parseConfig(text))).toEqual([
      { name: 'review.mod', meant: 'review.mode' },
      { name: 'checks.1.timout_s', meant: 'checks.1.timeout_s' },
      { name: 'revew', meant: 'review' },
      { name: 'stale_after_minute', meant: 'stale_after_minutes' },
    ]);
  });
});

describe('view files', () => {
  it('reads a saved view', () => {
    expect(parseView(fixture('format/view.json'))).toEqual({
      name: 'my-bugs',
      query: 'type:bug assignee:me sort:priority',
      layout: 'list',
      group_by: 'priority',
    });
  });

  it('writes it back without changing a byte', () => {
    const golden = fixture('format/view.json');
    expect(serializeView(parseView(golden))).toBe(golden);
  });

  it('fills in the layout and keeps keys it does not know after its own', () => {
    const view = parseView('{"colour": "red", "query": "type:bug", "name": "bugs"}');
    expect(view).toEqual({
      name: 'bugs',
      query: 'type:bug',
      layout: 'board',
      extra: { colour: 'red' },
    });
    expect(serializeView(view)).toBe(
      '{\n  "name": "bugs",\n  "query": "type:bug",\n  "layout": "board",\n  "colour": "red"\n}\n',
    );
  });

  it('refuses a view with no query, and text that is not JSON', () => {
    const missing = caught(() => parseView('{"name": "bugs"}'));
    expect(missing.code).toBe('PARSE_ERROR');
    expect(missing.message).toContain('The view is not valid.');
    expect(caught(() => parseView('name: bugs')).message).toContain(
      'The view file is not valid JSON',
    );
    expect(caught(() => parseView('"bugs"')).message).toBe('The view file must be a JSON object.');
  });
});
