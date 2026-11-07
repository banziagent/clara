/**
 * A unified diff, as `ticket.changes` gives it, split into its files and lines for the review
 * room (D9). The diff is text from a branch an agent wrote, so it is only ever split and
 * shown as text: nothing in it is read as markup, and nothing is run.
 */

export type DiffSign = 'add' | 'remove' | 'context' | 'hunk' | 'note';

export interface DiffLine {
  sign: DiffSign;
  /** The line without its sign, or a hunk's header or a note as it came. */
  text: string;
}

export interface DiffFile {
  /** The file's path after the change, or before it when the file was deleted. */
  path: string;
  /** The path before, when the file was renamed. */
  from?: string;
  added: number;
  removed: number;
  /** Binary files have no lines to show. */
  binary: boolean;
  lines: DiffLine[];
}

const HEADER = /^diff --git (?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/;

/** Git writes an unusual path in quotes, with its bytes escaped in octal. */
function unquote(path: string): string {
  if (!/\\[0-7]{3}|\\["\\tn]/.test(path)) return path;
  const bytes: number[] = [];
  for (let i = 0; i < path.length; i++) {
    const char = path[i] as string;
    if (char === '\\' && /^[0-7]{3}$/.test(path.slice(i + 1, i + 4))) {
      bytes.push(Number.parseInt(path.slice(i + 1, i + 4), 8));
      i += 3;
    } else if (char === '\\' && i + 1 < path.length) {
      const next = path[i + 1] as string;
      bytes.push((next === 'n' ? '\n' : next === 't' ? '\t' : next).charCodeAt(0));
      i += 1;
    } else {
      bytes.push(...new TextEncoder().encode(char));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** The files of a unified diff, each with its lines and counts, in the diff's order. */
export function splitDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined;
  let inHunk = false;
  for (const line of text.split('\n')) {
    const header = HEADER.exec(line);
    if (header !== null) {
      const before = unquote(header[1] ?? '');
      const after = unquote(header[2] ?? '');
      file = { path: after, added: 0, removed: 0, binary: false, lines: [] };
      if (before !== after) file.from = before;
      files.push(file);
      inHunk = false;
      continue;
    }
    if (file === undefined) continue;
    if (line.startsWith('@@')) {
      inHunk = true;
      file.lines.push({ sign: 'hunk', text: line });
    } else if (!inHunk) {
      // The lines between a file's header and its first hunk say what kind of change it is.
      if (line.startsWith('deleted file')) file.lines.push({ sign: 'note', text: 'Deleted' });
      else if (line.startsWith('new file')) file.lines.push({ sign: 'note', text: 'Added' });
      else if (line.startsWith('Binary files')) {
        file.binary = true;
        file.lines.push({ sign: 'note', text: 'A binary file: no lines to show.' });
      } else if (line.startsWith('rename from ')) file.from = unquote(line.slice(12));
    } else if (line.startsWith('+')) {
      file.added++;
      file.lines.push({ sign: 'add', text: line.slice(1) });
    } else if (line.startsWith('-')) {
      file.removed++;
      file.lines.push({ sign: 'remove', text: line.slice(1) });
    } else if (line.startsWith(' ')) {
      file.lines.push({ sign: 'context', text: line.slice(1) });
    } else if (line.startsWith('\\')) {
      file.lines.push({ sign: 'note', text: line.slice(2) });
    }
  }
  return files;
}

/** A file with more changed lines than this starts folded. */
export const FOLDED_LINES = 300;
