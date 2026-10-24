import { describe, expect, it } from 'vitest';
import { IDEA_LIMIT as LIBRARY_LIMIT } from '../../../library/ops/context.js';
import { IDEA_LIMIT, newest, stateOf, wordCount } from '../../../web/views/idea/facts.js';

describe('the idea editor', () => {
  it('stops at the length the board saves', () => {
    expect(IDEA_LIMIT).toBe(LIBRARY_LIMIT);
  });

  it('shows the newer of the last reading and the last save', () => {
    const reading = { text: 'old', at: 10 };
    const saved = { text: 'mine', at: 20 };
    expect(newest(undefined, undefined)).toBeUndefined();
    expect(newest(reading, undefined)).toBe(reading);
    expect(newest(undefined, saved)).toBe(saved);
    // A reading asked before the save, answering after it, does not put the old text back.
    expect(newest(reading, saved)).toBe(saved);
    expect(newest({ text: 'theirs', at: 30 }, saved)?.text).toBe('theirs');
  });

  it('says whether an edit is saved, waiting, made over a newer idea or too long', () => {
    expect(stateOf('same', 'same', 'same')).toBe('saved');
    expect(stateOf('typed', 'start', 'start')).toBe('unsaved');
    expect(stateOf('typed', 'start', 'someone else saved')).toBe('stale');
    expect(stateOf('x'.repeat(IDEA_LIMIT + 1), '', '')).toBe('too-long');
    expect(stateOf('x'.repeat(IDEA_LIMIT), '', '')).toBe('unsaved');
    // Nothing typed is nothing to save, however long the idea already is.
    const long = 'x'.repeat(IDEA_LIMIT + 1);
    expect(stateOf(long, long, long)).toBe('saved');
  });

  it('counts words, not Markdown marks', () => {
    expect(wordCount('')).toBe(0);
    expect(wordCount('# Clara\n\n- one\n- two-step **bold** move')).toBe(5);
    expect(wordCount("It's 2026 and we’re shipping")).toBe(5);
    expect(wordCount('--- *** ###')).toBe(0);
    expect(wordCount('Café über naïve')).toBe(3);
  });
});
