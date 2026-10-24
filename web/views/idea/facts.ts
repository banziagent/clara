/**
 * The idea editor's sums, apart from the page so that each is tested without a browser.
 */

/**
 * The longest idea `idea.update` saves (`IDEA_LIMIT` in library/ops/context.ts, which the page
 * does not load: it would bring every operation's schema with it). A test keeps the two equal.
 */
export const IDEA_LIMIT = 200_000;

/** A text with the moment it was asked for or saved, so that of two the newer wins. */
export interface Dated {
  text: string;
  at: number;
}

/**
 * The idea as the board has it: the last reading, or the last save from this page when that
 * came after the reading was asked for. A reading asked before a save may answer after it,
 * and must not put the old text back.
 */
export function newest(reading: Dated | undefined, saved: Dated | undefined): Dated | undefined {
  if (saved === undefined) return reading;
  if (reading === undefined) return saved;
  return reading.at > saved.at ? reading : saved;
}

export type IdeaState = 'saved' | 'unsaved' | 'stale' | 'too-long';

/**
 * Where an edit stands. `base` is the text the edit started from and `current` the idea as
 * the board has it now: an edit made over an older text is stale, and saving it as it is
 * would be refused rather than put one person's words over another's unseen.
 */
export function stateOf(text: string, base: string, current: string): IdeaState {
  if (text === base) return 'saved';
  if (text.length > IDEA_LIMIT) return 'too-long';
  return base === current ? 'unsaved' : 'stale';
}

/** Words as a reader counts them: Markdown's marks are not words. */
export function wordCount(text: string): number {
  return text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0;
}
