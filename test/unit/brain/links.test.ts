/**
 * Links between notes (D-165): `[[wikilinks]]` read the way Obsidian reads them, ticket ids
 * named in passing, and code that is never a link.
 */
import { describe, expect, it } from 'vitest';
import {
  linkResolver,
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
