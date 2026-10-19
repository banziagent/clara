/**
 * The edits `clara setup` makes to files it shares with an agent and the people who use it.
 * Each one changes Clara's entry or Clara's block and no other byte, and leaves a file it
 * cannot read for sure alone, with the reason.
 */
import { describe, expect, it } from 'vitest';
import {
  type Edit,
  JsonSyntaxError,
  jsonValue,
  type Markers,
  outsideBlock,
  parseJsonc,
  readJson,
  sameJson,
  setBlock,
  setFields,
  setJson,
  tomlAfterBlock,
  tomlDefines,
  tomlValue,
} from '../../../cli/config-edit.js';
import { fc } from '../../helpers/property.js';

/** The new text of an edit that must succeed. */
function content(edit: Edit): string {
  if (!edit.ok) throw new Error(`refused: ${edit.why}`);
  return edit.content;
}

function refusal(edit: Edit): string {
  if (edit.ok) throw new Error(`expected a refusal, got:\n${edit.content}`);
  return edit.why;
}

const SERVER = { command: 'npx', args: ['-y', 'clara', 'mcp'] };

describe('parseJsonc', () => {
  it('reads comments and trailing commas as agents’ settings files write them', () => {
    const text = `﻿// settings\n{\n  /* theme */ "theme": "dark", // the one I like\n  "list": [1, 2,],\n}\n`;
    expect(jsonValue(parseJsonc(text))).toEqual({ theme: 'dark', list: [1, 2] });
  });

  it('names the line of a mistake', () => {
    expect(() => parseJsonc('{\n  "a": 1\n  "b": 2\n}')).toThrow(/on line 3/);
    expect(() => parseJsonc('{ /* never closed }')).toThrow(JsonSyntaxError);
    expect(() => parseJsonc('{"a": 1} {"b": 2}')).toThrow(/more after the end/);
    expect(() => parseJsonc('{"a": "one\nline"}')).toThrow(/past the end of its line/);
    expect(() => parseJsonc('')).toThrow(/ends where a value should be/);
  });

  it('keeps a key written twice as JSON.parse does, the last one, and treats __proto__ as a key', () => {
    const value = jsonValue(parseJsonc('{"a": 1, "a": 2, "__proto__": {"polluted": true}}'));
    expect(value).toEqual(JSON.parse('{"a": 2, "__proto__": {"polluted": true}}'));
    expect(Object.hasOwn(value as object, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('sameJson', () => {
  it('ignores the order of keys and nothing else', () => {
    expect(sameJson({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(sameJson([1, 2], [2, 1])).toBe(false);
    expect(sameJson({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameJson({ a: [] }, { a: {} })).toBe(false);
    expect(sameJson(null, {})).toBe(false);
  });
});

describe('setJson', () => {
  it('writes a new file when there is none, or only white space', () => {
    const expected =
      '{\n  "mcpServers": {\n    "clara": {\n      "command": "npx"\n    }\n  }\n}\n';
    expect(content(setJson(undefined, ['mcpServers', 'clara'], { command: 'npx' }))).toBe(expected);
    expect(content(setJson('  \n', ['mcpServers', 'clara'], { command: 'npx' }))).toBe(expected);
  });

  it('adds Clara’s entry beside the others and changes no other byte', () => {
    const before = [
      '{',
      '  // Servers for this repository.',
      '  "mcpServers": {',
      '    "github": { "command": "gh-mcp" }, // the team’s',
      '  },',
      '  "theme": "dark"',
      '}',
      '',
    ].join('\n');
    const after = content(setJson(before, ['mcpServers', 'clara'], SERVER));
    expect(after).toBe(
      [
        '{',
        '  // Servers for this repository.',
        '  "mcpServers": {',
        '    "github": { "command": "gh-mcp" }, // the team’s',
        '    "clara": {',
        '      "command": "npx",',
        '      "args": [',
        '        "-y",',
        '        "clara",',
        '        "mcp"',
        '      ]',
        '    }',
        '  },',
        '  "theme": "dark"',
        '}',
        '',
      ].join('\n'),
    );
    expect(jsonValue(parseJsonc(after))).toEqual({
      mcpServers: { github: { command: 'gh-mcp' }, clara: SERVER },
      theme: 'dark',
    });
  });

  it('puts the comma after the last value, before a comment that follows it', () => {
    const before = '{\n  "a": 1 // one\n  /* the end */\n}\n';
    expect(content(setJson(before, ['b'], 2))).toBe(
      '{\n  "a": 1, // one\n  /* the end */\n  "b": 2\n}\n',
    );
  });

  it('creates the objects on the way to the key', () => {
    const after = content(setJson('{\n  "a": 1\n}\n', ['mcp', 'servers', 'clara'], { x: 1 }));
    expect(after).toBe(
      '{\n  "a": 1,\n  "mcp": {\n    "servers": {\n      "clara": {\n        "x": 1\n      }\n    }\n  }\n}\n',
    );
  });

  it('opens an empty object onto lines, at the file’s indentation', () => {
    expect(content(setJson('{}\n', ['a'], 1))).toBe('{\n  "a": 1\n}\n');
    expect(content(setJson('{\n    "s": {}\n}\n', ['s', 'a'], 1))).toBe(
      '{\n    "s": {\n        "a": 1\n    }\n}\n',
    );
  });

  it('keeps tabs, Windows line endings and a missing final newline', () => {
    const tabs = '{\r\n\t"a": {\r\n\t\t"b": 1\r\n\t}\r\n}';
    expect(content(setJson(tabs, ['a', 'c'], [1]))).toBe(
      '{\r\n\t"a": {\r\n\t\t"b": 1,\r\n\t\t"c": [\r\n\t\t\t1\r\n\t\t]\r\n\t}\r\n}',
    );
  });

  it('keeps a file written on one line on one line', () => {
    expect(content(setJson('{"a": 1}\n', ['b'], { c: [1, 2] }))).toBe(
      '{"a": 1, "b": {"c":[1,2]}}\n',
    );
    expect(content(setJson('{"a": {}}', ['a', 'b'], 1))).toBe('{"a": {"b": 1}}');
  });

  it('writes before a comment that runs to the end of the line, never inside it', () => {
    const entry = { command: 'clara' };
    const cases: [string, string[], string][] = [
      ['{"a": 1 // note\n}', ['b'], '{"a": 1, "b": {"command":"clara"} // note\n}'],
      ['{"a": 1, // note\n}', ['b'], '{"a": 1, "b": {"command":"clara"}, // note\n}'],
      [
        '{"mcp": { // servers go here\n}}',
        ['mcp', 'clara'],
        '{"mcp": {"clara": {"command":"clara"} // servers go here\n}}',
      ],
    ];
    for (const [before, path, after] of cases) {
      const written = content(setJson(before, path, entry));
      expect(written).toBe(after);
      expect(readJson(written, path)).toEqual(entry);
    }
  });

  it('either refuses or writes a file that reads back with the entry and every other value', () => {
    // Settings files as people write them: comments of both kinds, trailing commas, one line
    // or many, in any mix. Whatever the layout, an edit never loses the entry or a neighbour.
    const gap = fc.constantFrom('', ' ', '\n  ', ' // c\n', ' /* c */ ', '\n// c\n  ', '\t');
    const leaf = fc.oneof(fc.integer({ min: 0, max: 9 }), fc.constant('x'), fc.constant([1]));
    const object = (value: fc.Arbitrary<unknown>) =>
      fc
        .record({
          keys: fc.uniqueArray(fc.constantFrom('a', 'b', 'mcp', 'clara'), { maxLength: 3 }),
          values: fc.array(value, { minLength: 3, maxLength: 3 }),
          gaps: fc.array(gap, { minLength: 13, maxLength: 13 }),
          trailing: fc.boolean(),
        })
        .map(({ keys, values, gaps, trailing }) => {
          const g = (i: number) => gaps[i] ?? '';
          const members = keys.map(
            (key, i) =>
              `${g(4 * i)}${JSON.stringify(key)}${g(4 * i + 1)}:${g(4 * i + 2)}${values[i]}`,
          );
          const comma = trailing && members.length > 0 ? ',' : '';
          return `{${members.join(`,${g(3)}`)}${comma}${g(12)}}`;
        });
    const nested = object(leaf.map((value) => JSON.stringify(value)));
    const file = object(
      fc.oneof(
        leaf.map((value) => JSON.stringify(value)),
        nested,
      ),
    );
    const path = fc.constantFrom(['b'], ['mcp', 'clara'], ['clara']);
    fc.assert(
      fc.property(file, path, (text, at) => {
        const before = readJson(text) as Record<string, unknown>;
        const edit = setJson(text, at, { command: 'clara' });
        if (!edit.ok) return;
        const after = readJson(edit.content) as Record<string, unknown>;
        expect(readJson(edit.content, at)).toEqual({ command: 'clara' });
        for (const key of Object.keys(before)) {
          if (key !== at[0]) expect(after[key]).toEqual(before[key]);
        }
      }),
    );
  });

  it('leaves an equal value alone, whatever the order of its keys', () => {
    const before = '{\n  "s": {\n    "args": ["-y"], "command": "npx"\n  }\n}\n';
    const edit = setJson(before, ['s'], { command: 'npx', args: ['-y'] });
    expect(edit).toEqual({ ok: true, changed: false, content: before });
  });

  it('replaces a different value in place, at its key’s indentation', () => {
    const before = '{\n  "s": {\n    "command": "node", // old\n    "keep": true\n  }\n}\n';
    expect(content(setJson(before, ['s', 'command'], ['npx', '-y']))).toBe(
      '{\n  "s": {\n    "command": [\n      "npx",\n      "-y"\n    ], // old\n    "keep": true\n  }\n}\n',
    );
  });

  it('changes the last of a key written twice, the one that counts', () => {
    expect(content(setJson('{"a": 1, "a": 2}', ['a'], 3))).toBe('{"a": 1, "a": 3}');
  });

  it('sets a missing value only, when asked to', () => {
    expect(setJson('{"a": 1}', ['a'], 2, true)).toEqual({
      ok: true,
      changed: false,
      content: '{"a": 1}',
    });
    expect(content(setJson('{"a": 1}', ['b'], 2, true))).toBe('{"a": 1, "b": 2}');
  });

  it('refuses a file that is not JSON, or has something else where an object belongs', () => {
    expect(refusal(setJson('{"a": 1,,}', ['b'], 1))).toMatch(/^it is not valid JSON: .* on line 1/);
    expect(refusal(setJson('{"mcp": []}', ['mcp', 'servers'], 1))).toBe('"mcp" is not an object');
    expect(refusal(setJson('[1]', ['a'], 1))).toBe('the file is not an object');
  });
});

describe('setFields', () => {
  it('sets each field, so one a person added stays', () => {
    const before =
      '{\n  "mcpServers": {\n    "clara": {\n      "command": "node",\n      "env": { "A": "1" }\n    }\n  }\n}\n';
    const after = content(setFields(before, ['mcpServers', 'clara'], SERVER));
    expect(readJson(after, ['mcpServers', 'clara'])).toEqual({ ...SERVER, env: { A: '1' } });
    expect(after).toContain('"env": { "A": "1" }');
  });

  it('keeps a field named in keep, which a person may have narrowed on purpose', () => {
    const before = '{"s": {"tools": ["clara_list"], "command": "npx"}}';
    const edit = setFields(before, ['s'], { command: 'npx', tools: ['*'] }, ['tools']);
    expect(edit).toEqual({ ok: true, changed: false, content: before });
    expect(
      readJson(content(setFields('{"s": {}}', ['s'], { tools: ['*'] }, ['tools'])), ['s']),
    ).toEqual({ tools: ['*'] });
  });

  it('writes the whole object when it is missing, and refuses a file that is not JSON', () => {
    expect(readJson(content(setFields('{}', ['a', 'b'], { c: 1 })))).toEqual({
      a: { b: { c: 1 } },
    });
    expect(refusal(setFields('{', ['a'], { c: 1 }))).toMatch(/not valid JSON/);
  });
});

describe('readJson', () => {
  it('reads the value at a path, or nothing when the text or the path is missing', () => {
    expect(readJson('{"a": {"b": [1]}}', ['a', 'b'])).toEqual([1]);
    expect(readJson('{"a": 1}', ['a', 'b'])).toBeUndefined();
    expect(readJson('{"a": 1}', ['toString'])).toBeUndefined();
    expect(readJson(undefined)).toBeUndefined();
    expect(readJson(' ')).toBeUndefined();
    expect(() => readJson('{')).toThrow(JsonSyntaxError);
  });
});

describe('setBlock', () => {
  const markers: Markers = { begin: '<!-- clara:begin', end: '<!-- clara:end -->' };
  const block = '<!-- clara:begin. Clara’s. -->\n## Clara\n\nWork the board.\n<!-- clara:end -->';

  it('writes a new file as the block alone', () => {
    expect(content(setBlock(undefined, block, markers))).toBe(`${block}\n`);
    expect(content(setBlock('', block, markers))).toBe(`${block}\n`);
  });

  it('adds the block after the text, with one blank line between', () => {
    expect(content(setBlock('# Notes', block, markers))).toBe(`# Notes\n\n${block}\n`);
    expect(content(setBlock('# Notes\n', block, markers))).toBe(`# Notes\n\n${block}\n`);
    expect(content(setBlock('# Notes\n\n', block, markers))).toBe(`# Notes\n\n${block}\n`);
  });

  it('replaces the block and leaves every line around it as it was', () => {
    const before = '# Notes\n\n<!-- clara:begin -->\nold\n<!-- clara:end -->\n\nMine, after.\n';
    expect(content(setBlock(before, block, markers))).toBe(`# Notes\n\n${block}\n\nMine, after.\n`);
  });

  it('changes nothing when the block is already as it should be', () => {
    const text = `# Notes\n\n${block}\n`;
    expect(setBlock(text, block, markers)).toEqual({ ok: true, changed: false, content: text });
  });

  it('writes the block with the file’s own line endings, and keeps a missing final newline', () => {
    const crlf = '# Notes\r\n\r\n<!-- clara:begin -->\r\nold\r\n<!-- clara:end -->';
    expect(content(setBlock(crlf, block, markers))).toBe(
      `# Notes\r\n\r\n${block.split('\n').join('\r\n')}`,
    );
    expect(content(setBlock('# Notes\r\n', block, markers))).toBe(
      `# Notes\r\n\r\n${block.split('\n').join('\r\n')}\r\n`,
    );
  });

  it('leaves a file with broken markers alone, rather than guess which lines are Clara’s', () => {
    const begin = '<!-- clara:begin -->';
    const end = '<!-- clara:end -->';
    expect(refusal(setBlock(`${begin}\na\n${end}\n${begin}\nb\n${end}\n`, block, markers))).toBe(
      'it has more than one Clara block',
    );
    expect(refusal(setBlock(`# Notes\n${begin}\nmine\n`, block, markers))).toMatch(
      /opens Clara's block but not the line that closes it/,
    );
    expect(refusal(setBlock(`mine\n${end}\n`, block, markers))).toMatch(
      /closes Clara's block but not the line that opens it/,
    );
    expect(refusal(setBlock(`${end}\nmine\n${begin}\n`, block, markers))).toMatch(
      /closes Clara's block comes before/,
    );
  });

  it('will not write a block without its markers', () => {
    expect(() => setBlock('', '## Clara', markers)).toThrow(/markers/);
  });

  it('gives back what a person wrote, without the block', () => {
    expect(outsideBlock(`mine\n${block}\nmore\n`, markers)).toBe('mine\nmore\n');
    expect(outsideBlock('only mine\n', markers)).toBe('only mine\n');
  });
});

describe('TOML', () => {
  const name = 'mcp_servers.clara';

  it('finds a table a person wrote, however they wrote it', () => {
    expect(tomlDefines('[mcp_servers.clara]\ncommand = "x"\n', name)).toBe(true);
    expect(tomlDefines('[ mcp_servers . "clara" ]\n', name)).toBe(true);
    expect(tomlDefines('[mcp_servers.clara.env]\nA = "1"\n', name)).toBe(true);
    expect(tomlDefines('[mcp_servers]\nclara = { command = "x" }\n', name)).toBe(true);
    expect(tomlDefines('mcp_servers.clara.command = "x"\n', name)).toBe(true);
    expect(tomlDefines('mcp_servers = { clara = { command = "x" } }\n', name)).toBe(true);
  });

  it('passes over other servers, comments and look-alikes', () => {
    expect(tomlDefines('[mcp_servers.github]\ncommand = "gh"\n', name)).toBe(false);
    expect(tomlDefines('# [mcp_servers.clara]\nmodel = "o3"\n', name)).toBe(false);
    expect(tomlDefines('[mcp_servers.clara_old]\n', name)).toBe(false);
    expect(tomlDefines('[profiles.clara]\nmodel = "o3"\n', name)).toBe(false);
  });

  it('notices a setting that would fall inside the table Clara’s block opens', () => {
    const markers: Markers = { begin: '# clara:begin', end: '# clara:end' };
    const block = '# clara:begin\n[mcp_servers.clara]\ncommand = "npx"\n# clara:end';
    expect(tomlAfterBlock(`model = "o3"\n${block}\n`, markers)).toBe(false);
    expect(tomlAfterBlock(`${block}\n\n# mine\n[profiles.x]\nmodel = "o3"\n`, markers)).toBe(false);
    expect(tomlAfterBlock(`${block}\n# mine\nmodel = "o3"\n`, markers)).toBe(true);
    expect(tomlAfterBlock('model = "o3"\n', markers)).toBe(false);
  });

  it('writes strings TOML reads back as written', () => {
    expect(tomlValue('npx')).toBe('"npx"');
    expect(tomlValue(['-y', 'a "b"', 'c\\d'])).toBe('["-y", "a \\"b\\"", "c\\\\d"]');
  });
});
