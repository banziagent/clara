/**
 * Writing inside the repository and nowhere else (D15). A repository is a stranger's text, and
 * a link it holds can lead anywhere: a folder `docs` that links to a home folder, or a file
 * `site/index.html` that links to `~/.bashrc`. So a path is inside only when it is inside
 * both as written and with every link followed, and Clara writes a file only as a plain file,
 * never through a link.
 */
import { constants, type Dirent } from 'node:fs';
import { type FileHandle, lstat, open, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fail } from '../library/errors.js';

/** Whether `path` is `folder` or inside it, as written. */
export function within(path: string, folder: string): boolean {
  const inside = relative(folder, path);
  return inside === '' || (!inside.startsWith('..') && !isAbsolute(inside));
}

/** The path with every link in the part of it that exists followed. */
export async function followed(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(await followed(parent), relative(parent, path));
  }
}

/** Whether `path` is inside `root` as written and with every link followed. */
export async function insideRoot(path: string, root: string): Promise<boolean> {
  return within(path, root) && within(await followed(path), await followed(root));
}

/**
 * Refuses a folder that holds a link anywhere in it. What Clara writes there, a website or a
 * badge, never holds one, so a link is someone else's and could lead out of the repository.
 */
/** A path as Clara shows it, with `/` between folders on every system, as git does. */
export function slashed(path: string): string {
  return path.split(sep).join('/');
}

export async function refuseLinks(folder: string, shown: string): Promise<void> {
  const pending = [folder];
  for (let folders = 0; pending.length > 0; folders += 1) {
    const at = pending.pop() as string;
    let entries: Dirent[];
    try {
      entries = await readdir(at, { withFileTypes: true });
    } catch (error) {
      // Nothing there, or a file: the caller says what it needs instead.
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') continue;
      throw error;
    }
    for (const entry of entries) {
      const path = join(at, entry.name);
      if (entry.isSymbolicLink()) {
        throw fail(
          'INVALID_PATH',
          `${slashed(join(shown, relative(folder, path)))} is a link, which could lead out of the repository.`,
          'Clara writes only plain files and folders. Remove the link, or choose a new folder.',
        );
      }
      if (entry.isDirectory()) pending.push(path);
    }
    if (folders > 10_000) {
      throw fail(
        'INVALID_PATH',
        `${slashed(shown)} holds too many folders to check.`,
        'Choose a new folder.',
      );
    }
  }
}

/**
 * Writes `text` to `path` as a plain file, replacing one that is there, and refuses when the
 * path is a link or anything but a file. Where the system can, the refusal is the opening
 * itself (O_NOFOLLOW), so nothing can swap in a link between the look and the write.
 */
export async function writePlain(path: string, text: string, shown: string): Promise<void> {
  const refused = () =>
    fail(
      'INVALID_PATH',
      `${slashed(shown)} is a link or not a plain file.`,
      'Clara writes only plain files, never through a link. Move it away, or name another file.',
    );
  try {
    if (!(await lstat(path)).isFile()) throw refused();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const flags =
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0);
  let file: FileHandle;
  try {
    file = await open(path, flags, 0o644);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw refused();
    throw error;
  }
  try {
    await file.writeFile(text, 'utf8');
  } finally {
    await file.close();
  }
}
