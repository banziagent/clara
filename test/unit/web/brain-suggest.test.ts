import { describe, expect, it } from 'vitest';
import {
  finishLink,
  linkChoices,
  linkQuery,
  linkTargetFor,
} from '../../../web/views/brain/suggest.js';

const notes = [
  { path: 'people/ada.md', name: 'ada', title: 'Ada Lovelace' },
  { path: 'notes/plan.md', name: 'plan', title: 'The plan' },
  { path: 'archive/plan.md', name: 'plan', title: 'Old plan' },
  { path: 'docs/adr.md', name: 'adr', title: 'Decisions so far' },
  { path: '@code/cli/run.ts', name: 'run.ts', title: 'run.ts' },
];

describe('[[ suggestions', () => {
  it('finds the link being typed, and nothing once it is closed or on another line', () => {
    expect(linkQuery('See [[ad', 8)).toEqual({ start: 6, query: 'ad' });
    expect(linkQuery('See [[', 6)).toEqual({ start: 6, query: '' });
    expect(linkQuery('See [[ada]] and', 15)).toBeUndefined();
    expect(linkQuery('[[ada\nmore', 10)).toBeUndefined();
    expect(linkQuery('[[ada#Ro', 8)).toBeUndefined();
    expect(linkQuery('[ada', 4)).toBeUndefined();
  });

  it('offers names that start with the words first, and never the code', () => {
    expect(linkChoices(notes, 'ad').map((note) => note.path)).toEqual([
      'people/ada.md',
      'docs/adr.md',
    ]);
    expect(linkChoices(notes, 'plan').map((note) => note.title)).toEqual(['Old plan', 'The plan']);
    expect(linkChoices(notes, 'lovelace').map((note) => note.path)).toEqual(['people/ada.md']);
    expect(linkChoices(notes, '').length).toBe(4);
    expect(linkChoices(notes, '', 2).length).toBe(2);
  });

  it('writes a link by name when the name leads only there, and by path when it does not', () => {
    const target = linkTargetFor(notes.map((note) => note.path));
    expect(target('people/ada.md')).toBe('ada');
    expect(target('archive/plan.md')).toBe('plan');
    expect(target('notes/plan.md')).toBe('notes/plan');
  });

  it('finishes the link and puts the caret after it, using a ]] already typed', () => {
    expect(finishLink('See [[ad', 6, 8, 'ada')).toEqual({ text: 'See [[ada]]', caret: 11 });
    expect(finishLink('See [[ad]] now', 6, 8, 'ada')).toEqual({
      text: 'See [[ada]] now',
      caret: 11,
    });
  });
});
