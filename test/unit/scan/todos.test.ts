import { describe, expect, it } from 'vitest';
import { originSchema } from '../../../library/model/schemas.js';
import { commentTitle, findComments, scanOrigins, textHash } from '../../../library/scan/todos.js';

/** What `findComments` found, as `line marker text` strings, which read well in a failure. */
function found(path: string, text: string): string[] {
  return findComments(path, text).map((c) => `${c.line} ${c.marker} ${c.text}`.trim());
}

describe('finding TODO and FIXME comments', () => {
  it('reads // and /* */ comments in C-like languages', () => {
    const text = [
      '// TODO: handle the empty case',
      'const retry = 3; // FIXME(ada) leaks a connection on retry',
      '/* TODO inline block */ run();',
      '/**',
      ' * Explains the function.',
      ' * TODO: a line inside a block comment',
      ' */',
      '/// TODO - three slashes',
      '//TODO',
    ].join('\n');
    expect(found('src/app.ts', text)).toEqual([
      '1 TODO handle the empty case',
      '2 FIXME leaks a connection on retry',
      '3 TODO inline block',
      '6 TODO a line inside a block comment',
      '8 TODO three slashes',
      '9 TODO',
    ]);
  });

  it('reads # comments, and -- comments in SQL and Lua', () => {
    expect(
      found('tools/build.py', '# TODO: cache the wheel\nx = 1  # FIXME - off by one\n'),
    ).toEqual(['1 TODO cache the wheel', '2 FIXME off by one']);
    expect(
      found('db/schema.sql', '-- TODO index this\nselect 1; -- FIXME: slow on big tables\n'),
    ).toEqual(['1 TODO index this', '2 FIXME slow on big tables']);
    expect(found('Dockerfile', 'FROM node:22\n# TODO pin the digest\n')).toEqual([
      '2 TODO pin the digest',
    ]);
  });

  it('reads <!-- --> comments in Markdown and HTML, and not a heading', () => {
    const text = [
      '# TODO list for the launch',
      '<!-- TODO: write the intro -->',
      '<!--',
      'FIXME the table is out of date',
      '-->',
      'We keep a TODO list in the wiki.',
    ].join('\n');
    expect(found('README.md', text)).toEqual([
      '2 TODO write the intro',
      '4 FIXME the table is out of date',
    ]);
  });

  it('counts only a marker in capitals that opens the comment', () => {
    const text = [
      '// we keep a TODO list here',
      '// todo: lower case is prose',
      '// TODOS are not todos',
      '// XXX and HACK are not looked for',
      'const todo = "TODO";',
    ].join('\n');
    expect(found('src/app.ts', text)).toEqual([]);
  });

  it('finds a TODO written inside a string, as a string is not told apart from code', () => {
    // Documented in library/scan/todos.ts and in the command's help: a person reads the
    // preview before applying it.
    expect(found('src/app.ts', 'const help = "// TODO in a string";\n')).toEqual([
      '1 TODO in a string";',
    ]);
  });

  it('is not thrown off by a glob that looks like a block comment', () => {
    const text = "const files = 'src/**/*.ts';\nrun(files);\n// TODO: after the glob\n";
    expect(found('src/app.ts', text)).toEqual(['3 TODO after the glob']);
  });

  it('reads a file of a language it does not know with every mark', () => {
    expect(found('notes/plan.weird', '// TODO a\n# TODO b\n-- TODO c\n<!-- TODO d -->\n')).toEqual([
      '1 TODO a',
      '2 TODO b',
      '3 TODO c',
      '4 TODO d',
    ]);
  });

  it('keeps the text on one line, without hidden characters, and cut short', () => {
    const text = `// TODO: one\ttwo \u202ethree\u202c\r\n// FIXME ${'x'.repeat(2000)}\r\n`;
    const [first, second] = findComments('a.ts', text);
    expect(first).toEqual({ line: 1, marker: 'TODO', text: 'one two three' });
    expect(second?.line).toBe(2);
    expect([...(second?.text ?? '')]).toHaveLength(1000);
  });
});

describe('the origin of a comment', () => {
  it('names the file and a hash of the words, not the line', () => {
    const [origin] = scanOrigins([{ path: 'src/app.ts', text: 'handle the empty case' }]);
    expect(origin).toBe(`scan:src/app.ts#${textHash('handle the empty case')}`);
    expect(textHash('handle the empty case')).toMatch(/^[0-9a-f]{16}$/);
    expect(textHash('handle the empty case')).not.toBe(textHash('handle the full case'));
  });

  it('tells apart the same words twice in one file, and in two files', () => {
    const origins = scanOrigins([
      { path: 'a.ts', text: '' },
      { path: 'a.ts', text: '' },
      { path: 'b.ts', text: '' },
    ]);
    expect(new Set(origins).size).toBe(3);
    expect(origins[1]).toBe(`${origins[0]}.2`);
  });

  it('is always an origin the ticket schema takes', () => {
    const origins = scanOrigins([
      { path: 'docs/my notes/ünïcode %.md', text: 'x' },
      { path: `${'deep/'.repeat(80)}file.ts`, text: 'x' },
    ]);
    expect(origins[0]).toBe(`scan:docs/my%20notes/%C3%BCn%C3%AFcode%20%25.md#${textHash('x')}`);
    expect(origins[1]).toMatch(/^scan:~[0-9a-f]{16}#[0-9a-f]{16}$/);
    for (const origin of origins) expect(originSchema.safeParse(origin).success, origin).toBe(true);
  });
});

describe('the title of a comment', () => {
  it('is its words, with a capital, cut at a word', () => {
    expect(commentTitle({ path: 'a.ts', marker: 'TODO', text: 'handle the empty case' })).toBe(
      'Handle the empty case',
    );
    expect(commentTitle({ path: 'a.ts', marker: 'TODO', text: 'parseUrl drops the port' })).toBe(
      'parseUrl drops the port',
    );
    const long = commentTitle({ path: 'a.ts', marker: 'TODO', text: 'word '.repeat(60).trim() });
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long).toMatch(/^Word word .* word…$/);
  });

  it('names the marker and the file when the comment says nothing more', () => {
    expect(commentTitle({ path: 'src/a.ts', marker: 'FIXME', text: '' })).toBe('FIXME in src/a.ts');
  });
});
