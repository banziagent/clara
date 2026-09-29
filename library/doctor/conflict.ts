/**
 * Git conflict markers. When two branches change the same file and git cannot merge them,
 * it writes both versions into the file between `<<<<<<<`, `=======` and `>>>>>>>` lines,
 * with the lines both versions share left outside the markers. With `merge.conflictStyle`
 * set to `diff3` or `zdiff3`, a `|||||||` section holds the common ancestor's lines as well.
 * These functions take such a file apart again.
 */

const OURS = /^<{7}(?: .*)?\r?$/;
const BASE = /^\|{7}(?: .*)?\r?$/;
const SPLIT = /^={7}\r?$/;
const THEIRS = /^>{7}(?: .*)?\r?$/;

/** The two versions a conflicted file holds: the branch merged into, and the branch merged. */
export interface ConflictSides {
  ours: string;
  theirs: string;
}

type Section = 'both' | 'ours' | 'base' | 'theirs';

interface Walked {
  ours: string[];
  theirs: string[];
  /** In file order: shared lines once, then each conflict's ours lines and theirs lines. */
  union: string[];
}

function walk(text: string): Walked | undefined {
  const ours: string[] = [];
  const theirs: string[] = [];
  const union: string[] = [];
  let section: Section = 'both';
  let conflicts = 0;
  for (const line of text.split('\n')) {
    if (section === 'both' && OURS.test(line)) {
      section = 'ours';
      conflicts += 1;
    } else if (section === 'ours' && BASE.test(line)) {
      section = 'base';
    } else if ((section === 'ours' || section === 'base') && SPLIT.test(line)) {
      section = 'theirs';
    } else if (section === 'theirs' && THEIRS.test(line)) {
      section = 'both';
    } else if (section === 'both') {
      ours.push(line);
      theirs.push(line);
      union.push(line);
    } else if (section === 'ours') {
      ours.push(line);
      union.push(line);
    } else if (section === 'theirs') {
      theirs.push(line);
      union.push(line);
    }
    // Lines in a base section are the ancestor's. Both sides changed them, so they go.
  }
  // An unfinished conflict is not one git wrote: leave the file to a person.
  if (conflicts === 0 || section !== 'both') return undefined;
  return { ours, theirs, union };
}

/** True when the text holds at least one complete conflict. */
export function hasConflict(text: string): boolean {
  return walk(text) !== undefined;
}

/** Both versions of a conflicted file, or nothing when the text holds no complete conflict. */
export function splitConflict(text: string): ConflictSides | undefined {
  const walked = walk(text);
  if (walked === undefined) return undefined;
  return { ours: walked.ours.join('\n'), theirs: walked.theirs.join('\n') };
}

/**
 * Every line of both versions, each once, in file order. This is how git's `union` merge
 * resolves a file, and it is right for the activity log, where every line is an event that
 * happened on one branch or the other and order is restored by sorting on the event id.
 */
export function unionOfConflict(text: string): string | undefined {
  const walked = walk(text);
  if (walked === undefined) return undefined;
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const line of walked.union) {
    if (line.trim() === '') continue;
    if (seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
  }
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}
