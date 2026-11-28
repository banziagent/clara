/**
 * Keeping the board on this machine (`brain.private`): the repository's `.gitignore` names the
 * board's folder, so git leaves it out, and Sync only pulls. Clara writes its two lines at the
 * end of the file and takes exactly those lines out again; the rest of the file is the
 * person's, and is never touched.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGit } from '../library/git/exec.js';

const MARK = '# The Clara board, kept on this machine (brain.private)';

/** The line that ignores the board's folder, from the top of the repository. */
function lineFor(board: string): string {
  return `/${board.replace(/^\/+|\/+$/g, '')}/`;
}

export interface Kept {
  /** What changed in `.gitignore`. */
  changed: 'added' | 'removed' | 'none';
  /** Board files git still tracks, which an ignore line does not take out of the repository. */
  tracked: number;
}

/**
 * Adds or removes the ignore line for `board` in `root`'s `.gitignore`. A line someone else
 * wrote that already ignores the board is left as it is, in both directions.
 */
export function keepPrivate(root: string, board: string, on: boolean): Kept {
  const path = join(root, '.gitignore');
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const line = lineFor(board);
  const lines = text.split('\n');
  const at = lines.findIndex(
    (each, n) => each.trim() === line && n > 0 && lines[n - 1]?.trim() === MARK,
  );
  let changed: Kept['changed'] = 'none';
  if (on && at === -1 && !lines.some((each) => each.trim() === line)) {
    const lead = text === '' || text.endsWith('\n') ? '' : '\n';
    writeFileSync(path, `${text}${lead}${text === '' ? '' : '\n'}${MARK}\n${line}\n`);
    changed = 'added';
  } else if (!on && at !== -1) {
    lines.splice(at - 1, 2);
    // The blank line Clara put before its own lines goes with them.
    if (at >= 2 && lines[at - 2] === '') lines.splice(at - 2, 1);
    writeFileSync(path, lines.join('\n'));
    changed = 'removed';
  }
  const listed = runGit(root, ['ls-files', '--', board]);
  const tracked = listed.ok ? listed.stdout.split('\n').filter((each) => each !== '').length : 0;
  return { changed, tracked };
}

/** Whether git ignores the board's folder here, by Clara's line or anyone's. */
export function boardIgnored(root: string, board: string): boolean {
  return runGit(root, ['check-ignore', '-q', '--', `${board.replace(/\/+$/, '')}/`]).ok;
}

/** What a person is told after the switch, in lines. */
export function keptLines(kept: Kept, board: string, on: boolean): string[] {
  const lines: string[] = [];
  if (on) {
    lines.push(
      kept.changed === 'added'
        ? `Added ${lineFor(board)} to .gitignore: the board is kept on this machine.`
        : 'The board is kept on this machine: .gitignore already leaves it out.',
    );
    if (kept.tracked > 0) {
      lines.push(
        `Git still tracks the ${kept.tracked === 1 ? 'file' : `${kept.tracked} files`} committed before. Run \`git rm -r --cached ${board}\` and commit, to take them out of the repository and keep them here.`,
      );
    }
  } else {
    lines.push(
      kept.changed === 'removed'
        ? `Took ${lineFor(board)} out of .gitignore: commit ${board} to share the board.`
        : `.gitignore had no line of Clara's for ${board}; any other line that leaves it out stays.`,
    );
  }
  return lines;
}
