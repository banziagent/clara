/**
 * Where the board is. Clara looks for `.clara/` in the folder it was started in and in each
 * folder above it, stopping at the top of the git repository. Inside a linked git worktree
 * it uses the main checkout's `.clara/` instead of the worktree's own copy (D13), so agents
 * working in parallel worktrees share one board. A repository with a `.clara.json` keeps its
 * board in a workspace instead, in the project folder the file names (D13, 2).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { type ClaraError, fail, isClaraError } from '../library/errors.js';
import { LINK_FILE, readLink, type WorkspaceLink } from '../library/node/workspace.js';

export interface BoardPlace {
  /** The `.clara` folder, whether it exists yet or not. */
  dir: string;
  /** The folder that holds it: the repository root, or where Clara was started. */
  root: string;
  exists: boolean;
  /** Set when Clara was started inside a linked worktree: that worktree's root. */
  worktree?: string;
  /** Set when the repository's `.clara.json` keeps its board in a workspace. */
  workspace?: WorkspaceLink;
  /**
   * Why the board cannot be reached, when `.clara.json` is broken or leads nowhere. Kept
   * here, not thrown, so commands that need no board still run; any that needs one says it.
   */
  problem?: ClaraError;
}

/** The board of the repository at `root`: its `.clara.json` link when it has one. */
function boardOf(root: string, worktree?: string): BoardPlace | undefined {
  const at = worktree === undefined ? {} : { worktree };
  try {
    const link = readLink(root);
    if (link !== undefined) {
      return {
        dir: link.dir,
        root,
        exists: existsSync(join(link.dir, 'config.json')),
        workspace: link,
        ...at,
      };
    }
  } catch (error) {
    if (!isClaraError(error)) throw error;
    return { dir: join(root, '.clara'), root, exists: false, problem: error, ...at };
  }
  return undefined;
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
        const linked = boardOf(main, dir);
        if (linked !== undefined) return linked;
        const board = join(main, '.clara');
        return { dir: board, root: main, exists: isDir(board), worktree: dir };
      }
    }
    if (existsSync(join(dir, LINK_FILE))) {
      const linked = boardOf(dir);
      if (linked !== undefined) return linked;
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

/**
 * The git checkout that holds the board's files, and the board's folder in it, with `/`: the
 * repository for a `.clara` board; for a workspace, the git repository the workspace is in,
 * or nothing when it is in none and its boards are plain files. A repository at the home folder
 * or the top of the disk holds a workspace only when the workspace is that folder: one there is
 * a dotfiles repository, and committing boards into it, or pushing them, is not what anyone meant.
 */
export function boardCheckout(place: BoardPlace): { root: string; board: string } | undefined {
  if (place.workspace === undefined) {
    return {
      root: place.root,
      board: relative(place.root, place.dir).split(sep).join('/') || '.clara',
    };
  }
  const start = place.workspace.workspace.dir;
  const home = resolve(homedir());
  let dir = start;
  for (;;) {
    const top = dir === home || dirname(dir) === dir;
    if (top && dir !== start) return undefined;
    if (existsSync(join(dir, '.git'))) {
      return { root: dir, board: relative(dir, place.dir).split(sep).join('/') };
    }
    const up = dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}

/** The refusal for a command that needs a board where there is none. */
export function noBoard(place: BoardPlace): ClaraError {
  if (place.problem !== undefined) return place.problem;
  if (place.workspace !== undefined) {
    return fail(
      'NO_BOARD',
      `The workspace ${place.workspace.workspace.name} has no project ${place.workspace.project} yet.`,
      `This repository's ${LINK_FILE} names it. Run \`clara init --workspace ${place.workspace.workspace.dir} --key ${place.workspace.project}\` to make it.`,
    );
  }
  return fail(
    'NO_BOARD',
    'There is no Clara board here.',
    place.worktree !== undefined
      ? `This is a git worktree; its board is ${place.dir}, which does not exist yet. Run \`clara init\` in the main checkout.`
      : 'Run `clara init` to set one up, or run Clara inside the repository that has one.',
  );
}
