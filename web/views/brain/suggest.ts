/**
 * What `[[` offers while a note is written: the notes whose name or title holds what was typed
 * after it, and the link each one is written as, by its name alone when that name leads only to
 * it, as the board's own links resolve (library/brain/links.ts). Pure, so it is tested without
 * a page.
 */
import { linkResolver } from '../../../library/brain/links.js';
import type { MapNote } from './facts.js';

/** The `[[` before the caret and what follows it, while a link is still being typed. */
export function linkQuery(
  text: string,
  caret: number,
): { start: number; query: string } | undefined {
  const before = text.slice(Math.max(0, caret - 200), caret);
  const match = /\[\[([^\][|#\n]*)$/.exec(before);
  if (match === null) return undefined;
  return { start: caret - (match[1] as string).length, query: match[1] as string };
}

/** The notes to offer for `query`: names that start with it first, then the rest that hold it. */
export function linkChoices(
  notes: readonly Pick<MapNote, 'path' | 'name' | 'title'>[],
  query: string,
  limit = 8,
): Pick<MapNote, 'path' | 'name' | 'title'>[] {
  const want = query.trim().toLowerCase();
  const scored: { note: Pick<MapNote, 'path' | 'name' | 'title'>; rank: number }[] = [];
  for (const note of notes) {
    if (note.path.startsWith('@code/')) continue;
    const name = note.name.toLowerCase();
    const title = note.title.toLowerCase();
    const rank =
      want === ''
        ? 2
        : name.startsWith(want) || title.startsWith(want)
          ? 0
          : name.includes(want) || title.includes(want) || note.path.toLowerCase().includes(want)
            ? 1
            : -1;
    if (rank >= 0) scored.push({ note, rank });
  }
  scored.sort((a, b) => a.rank - b.rank || a.note.title.localeCompare(b.note.title));
  return scored.slice(0, limit).map((each) => each.note);
}

/** How a link to `path` is written: its name when that leads only to it, else its path. */
export function linkTargetFor(paths: readonly string[]): (path: string) => string {
  const resolve = linkResolver(paths);
  return (path) => {
    const bare = path.replace(/\.md$/i, '');
    const name = bare.split('/').pop() ?? bare;
    return resolve(name) === path ? name : bare;
  };
}

/** The text with the link typed at `start` finished as `[[target]]`, and the caret after it. */
export function finishLink(
  text: string,
  start: number,
  caret: number,
  target: string,
): { text: string; caret: number } {
  const rest = text.slice(caret);
  const closed = rest.startsWith(']]');
  const inserted = `${target}]]`;
  return {
    text: text.slice(0, start) + inserted + (closed ? rest.slice(2) : rest),
    caret: start + inserted.length,
  };
}
