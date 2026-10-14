/**
 * Where the board is. Clara looks for `.clara/` in the folder it was started in and in each
 * folder above it, stopping at the top of the git repository. Inside a linked git worktree
 * it uses the main checkout's `.clara/` instead of the worktree's own copy (D13), so agents
 * working in parallel worktrees share one board.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { type ClaraError, fail } from '../library/errors.js';

export interface BoardPlace {
  /** The `.clara` folder, whether it exists yet or not. */
  dir: string;
  /** The folder that holds it: the repository root, or where Clara was started. */
  root: string;
  exists: boolean;
  /** Set when Clara was started inside a linked worktree: that worktree's root. */
  worktree?: string;
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * The main checkout of a linked worktree, from its `.git` file. A linked worktree's git
 * folder holds a `commondir` file pointing at the main repository's `.git`; a submodule's
 * does not, so submodules count as repositories of their own.
 */
export function mainCheckoutOf(worktreeRoot: string): string | undefined {
  let text: string;
  try {
    text = readFileSync(join(worktreeRoot, '.git'), 'utf8');
  } catch {
    return undefined;
  }
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(text);
  if (!match?.[1]) return undefined;
  const gitDir = resolve(worktreeRoot, match[1]);
  let common: string;
  try {
    common = readFileSync(join(gitDir, 'commondir'), 'utf8').trim();
  } catch {
    return undefined;
  }
  const commonDir = isAbsolute(common) ? common : resolve(gitDir, common);
  return dirname(commonDir);
}

/** Finds the board for a working folder. When there is none, says where `init` would put it. */
export function findBoard(cwd: string): BoardPlace {
  let dir = resolve(cwd);
  for (;;) {
    const git = join(dir, '.git');
    if (isFile(git)) {
      const main = mainCheckoutOf(dir);
      if (main !== undefined) {
        const board = join(main, '.clara');
        return { dir: board, root: main, exists: isDir(board), worktree: dir };
      }
    }
    const board = join(dir, '.clara');
    if (isDir(board) && existsSync(join(board, 'config.json'))) {
      return { dir: board, root: dir, exists: true };
    }
    if (existsSync(git)) return { dir: board, root: dir, exists: isDir(board) };
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  const start = resolve(cwd);
  return { dir: join(start, '.clara'), root: start, exists: isDir(join(start, '.clara')) };
}

/** The refusal for a command that needs a board where there is none. */
export function noBoard(place: BoardPlace): ClaraError {
  return fail(
    'NO_BOARD',
    'There is no Clara board here.',
    place.worktree !== undefined
      ? `This is a git worktree; its board is ${place.dir}, which does not exist yet. Run \`clara init\` in the main checkout.`
      : 'Run `clara init` to set one up, or run Clara inside the repository that has one.',
  );
}
