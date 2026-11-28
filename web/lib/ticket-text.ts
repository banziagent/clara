/**
 * A ticket's text as the panel shows it: the handoff note, which the last holder left for the
 * next, apart and first; the rest in place, its task boxes still ticking the right line of the
 * whole text.
 */
import {
  getSection,
  HANDOFF_TITLE,
  ORIGINAL_TITLE,
  parseCriteria,
  sectionRange,
} from '../../library/format/body.js';

export interface SplitText {
  /** The text without its handoff section. */
  rest: string;
  /** What the handoff section says, without its heading; none when it has no words. */
  handoff: string | undefined;
  /** Where a place in `rest` is in the whole text. */
  whole(offset: number): number;
}

export function splitHandoff(body: string): SplitText {
  const range = sectionRange(body, HANDOFF_TITLE);
  if (range === undefined) return { rest: body, handoff: undefined, whole: (offset) => offset };
  // Read as the board reads it for the card, so the panel and the card say the same.
  const handoff = getSection(body, HANDOFF_TITLE)?.trim() ?? '';
  const cut = range.end - range.start;
  return {
    rest: body.slice(0, range.start) + body.slice(range.end),
    handoff: handoff === '' ? undefined : handoff,
    whole: (offset) => (offset >= range.start ? offset + cut : offset),
  };
}

/**
 * The text without its `## Original` section, which the panel shows folded on its own: what a
 * person first wrote, kept when the ticket was refined (D-160). `whole` maps a place in the
 * rest back to the text it came from, as `splitHandoff`'s does.
 */
export function splitOriginal(text: string): {
  rest: string;
  original: string | undefined;
  whole(offset: number): number;
} {
  const range = sectionRange(text, ORIGINAL_TITLE);
  if (range === undefined) return { rest: text, original: undefined, whole: (offset) => offset };
  const original = getSection(text, ORIGINAL_TITLE)?.trim() ?? '';
  const cut = range.end - range.start;
  return {
    rest: text.slice(0, range.start) + text.slice(range.end),
    original: original === '' ? undefined : original,
    whole: (offset) => (offset >= range.start ? offset + cut : offset),
  };
}

/** The criteria count a card shows for this text, counted as the board counts it. */
export function criteriaOf(body: string): { done: number; total: number } {
  const criteria = parseCriteria(body);
  return { done: criteria.filter((item) => item.done).length, total: criteria.length };
}

/** Criteria as a person types them, one per line, without blank lines or list marks. */
export function typedCriteria(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/, '').trim())
    .filter((line) => line !== '');
}
