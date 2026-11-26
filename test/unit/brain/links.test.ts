/**
 * Links between notes (D-165): `[[wikilinks]]` read the way Obsidian reads them, ticket ids
 * named in passing, and code that is never a link.
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_MENTIONS_LIMIT,
  codeMentions,
  joinRepoPath,
  linkResolver,
  markdownLinks,
  noteName,
  ticketMentions,
  wikilinks,
  withoutCode,
} from '../../../library/brain/links.js';

describe('wikilinks', () => {
  it('reads targets, headings and aliases, embeds too', () => {
    expect(
      wikilinks('See [[Phase 1]], [[docs/idea#Who|the brief]] and ![[diagram]]. Not [[ ]].'),
    ).toEqual([
      { target: 'Phase 1' },
      { target: 'docs/idea', heading: 'Who', alias: 'the brief' },
      { target: 'diagram' },
    ]);
  });

  it('leaves out links inside code', () => {
    const text = ['Real [[one]].', '```', '[[fenced]]', '```', 'and `[[inline]]` too.'].join('\n');
    expect(wikilinks(text)).toEqual([{ target: 'one' }]);
  });

  it('keeps the length and lines of text it blanks', () => {
    const text = 'a `code` b\n~~~\nx\n~~~\nc';
    const blank = withoutCode(text);
    expect(blank.split('\n')).toHaveLength(text.split('\n').length);
    expect(blank.split('\n')[0]).toHaveLength('a `code` b'.length);
  });
});

describe('ticketMentions', () => {
  it('finds each id of the key once, not inside other words or code', () => {
    expect(
      ticketMentions('CLA-1 and CLA-12, CLA-1 again; XCLA-3, CLA-0, `CLA-7`, OTHER-2', 'CLA'),
    ).toEqual(['CLA-1', 'CLA-12']);
  });
});

describe('linkResolver', () => {
  const resolve = linkResolver([
    'Home.md',
    'docs/status.md',
    'phases/Phase 1.md',
    'notes/status.md',
    'tickets/CLA-1.md',
  ]);

  it('matches an exact path, with or without .md, in any case', () => {
    expect(resolve('docs/status.md')).toBe('docs/status.md');
    expect(resolve('notes/STATUS')).toBe('notes/status.md');
    expect(resolve('./Home')).toBe('Home.md');
  });

  it('takes the note nearest the top for a bare name, then the first by path', () => {
    expect(resolve('status')).toBe('docs/status.md');
    expect(resolve('phase 1')).toBe('phases/Phase 1.md');
    expect(resolve('CLA-1')).toBe('tickets/CLA-1.md');
  });

  it('matches a folder and name against the end of a path, and nothing else', () => {
    expect(resolve('phases/Phase 1')).toBe('phases/Phase 1.md');
    expect(resolve('people/status')).toBeUndefined();
    expect(resolve('nowhere')).toBeUndefined();
  });

  it('names a note by its file name', () => {
    expect(noteName('phases/Phase 1.md')).toBe('Phase 1');
    expect(noteName('README')).toBe('README');
  });
});

describe('Markdown links (D-170)', () => {
  it('reads the places a note links, leaving out the web, mail, headings and code', () => {
    const text = [
      'Read [the spec](SPEC.md "The spec"), [setup](../docs/Getting%20started.md#install)',
      'and ![a diagram](media/flow.png). Not [the site](https://example.com), [mail](mailto:a@b.c),',
      '[a heading](#why) or `[code](inside.md)`. Twice: [again](SPEC.md). <[angled](<Plan.md>)>',
    ].join('\n');
    expect(markdownLinks(text)).toEqual([
      'SPEC.md',
      '../docs/Getting started.md',
      'media/flow.png',
      'Plan.md',
    ]);
  });

  it('joins a link to the folder of the file it is in, and never climbs out', () => {
    expect(joinRepoPath('docs/SPEC.md', '../README.md')).toBe('README.md');
    expect(joinRepoPath('docs/SPEC.md', './FORMAT.md')).toBe('docs/FORMAT.md');
    expect(joinRepoPath('docs/SPEC.md', '/cli/run.ts')).toBe('cli/run.ts');
    expect(joinRepoPath('.clara/notes/a.md', '../../docs/x.md')).toBe('docs/x.md');
    expect(joinRepoPath('README.md', '../../etc/passwd')).toBeUndefined();
    expect(joinRepoPath('docs/a.md', '..')).toBeUndefined();
  });
});

describe('paths named in passing (D-170)', () => {
  it('finds file paths in text and code, once each, and nothing hidden or climbing out', () => {
    const text = [
      'Fix `library/model/schemas.ts` and cli/run.ts:291, then web/views/brain/canvas.tsx.',
      'Again library/model/schemas.ts. Not https://example.com/a/b.js, @scope/pkg/index.js,',
      '../secret/key.pem, .github/workflows/ci.yml, a sentence ending in folder/file.',
      'Nor a version 1.2.3 or a bare name.ts.',
    ].join('\n');
    expect(codeMentions(text)).toEqual([
      'library/model/schemas.ts',
      'cli/run.ts',
      'web/views/brain/canvas.tsx',
    ]);
  });

  it('stops at a limit, so a pasted listing cannot make thousands of nodes', () => {
    const listing = Array.from({ length: 300 }, (_, n) => `src/file${n}.ts`).join('\n');
    expect(codeMentions(listing)).toHaveLength(CODE_MENTIONS_LIMIT);
  });
});
