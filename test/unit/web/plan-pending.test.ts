/** The plan's edits on their way: when Apply may go, and which answer the page shows. */
import { describe, expect, it } from 'vitest';
import { pendingEdits } from '../../../web/views/idea/pending.js';

describe('the plan’s edits on their way', () => {
  it('takes the answer of an edit that went alone', () => {
    const pending = pendingEdits();
    pending.start('S3');
    expect(pending.items).toEqual(['S3']);
    expect(pending.finish('S3')).toBe('take');
    expect(pending.items).toEqual([]);
  });

  it('waits while others are on their way, and reads the plan again once the last is back', () => {
    const pending = pendingEdits();
    pending.start('S3');
    pending.start('E2');
    // Either may come back first; neither answer holds the other's change for sure.
    expect(pending.finish('E2')).toBe('wait');
    expect(pending.items).toEqual(['S3']);
    expect(pending.finish('S3')).toBe('read');
    // The next edit alone is taken again.
    pending.start('S1');
    expect(pending.finish('S1')).toBe('take');
  });

  it('counts two edits of one item as two', () => {
    const pending = pendingEdits();
    pending.start('S2');
    pending.start('S2');
    expect(pending.finish('S2')).toBe('wait');
    expect(pending.items).toEqual(['S2']);
    expect(pending.finish('S2')).toBe('read');
  });

  it('counts an edit that crossed one already back as crossed', () => {
    const pending = pendingEdits();
    pending.start('S1');
    pending.start('S2');
    expect(pending.finish('S1')).toBe('wait');
    pending.start('S3');
    expect(pending.finish('S2')).toBe('wait');
    expect(pending.finish('S3')).toBe('read');
  });
});
