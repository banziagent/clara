/**
 * The repository's own documents and files, read for the brain (D-170): Karpathy's raw layer,
 * which the wiki reads and never writes. Everything here is read only, and held to the
 * repository (D15): a pattern or path that climbs out, starts at the root of the disk or names
 * a private folder is refused; a symbolic link is never followed; a file whose real path is
 * outside the repository is skipped; and there are limits on size and count, so a vast
 * repository costs a bounded walk.
 */
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { RepoSources, SourceFile } from '../model/changes.js';

/** The most bytes of one document read; a longer one is skipped. */
export const SOURCE_BYTES = 256 * 1024;
/** The most documents read. */
export const SOURCE_FILES = 2_000;
/** The most folders and files looked at in one walk. */
const WALK_ENTRIES = 40_000;
/** The most paths one question about which files exist may ask. */
const EXISTS_LIMIT = 5_000;
/** Folders never walked: dependencies, builds, and everything hidden, `.git` and `.clara` too. */
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'coverage', 'vendor', 'target', 'out']);

/** A path inside the repository: relative, forward slashes, no step out, nothing hidden. */
export function repoPathOk(path: string): boolean {
  if (typeof path !== 'string' || path === '' || path.length > 512) return false;
  if (path.startsWith('/') || path.includes('\\') || path.includes('\0')) return false;
  return path
    .split('/')
    .every((part) => part !== '' && part !== '..' && !part.startsWith('.') && !SKIPPED.has(part));
}

/** A pattern as a regular expression: `*` within a name, `**` across folders. */
export function globPattern(glob: string): RegExp {
  let out = '';
  const parts = glob.split('/');
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    if (part === '**') {
      out += last ? '.*' : '(?:[^/]+/)*';
      return;
    }
    out += part
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]');
    if (!last) out += '/';
  });
  return new RegExp(`^${out}$`);
}

/** The folder a pattern can start its walk from: `docs/**\/*.md` from `docs`. */
function walkRoot(glob: string): string {
  const fixed: string[] = [];
  for (const part of glob.split('/').slice(0, -1)) {
    if (/[*?[]/.test(part)) break;
    fixed.push(part);
  }
  return fixed.join('/');
}

/** Whether a real path is the repository's root or inside it. */
function inside(root: string, real: string): boolean {
  return real === root || real.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

/** Reads the repository whose top is `top`, with the board in the folder `dir`. */
export function repoSources(top: string, dir?: string): RepoSources {
  const board = dir === undefined ? '.clara' : relative(top, dir).split(sep).join('/');
  let root: string | undefined;
  const realRoot = (): string => {
    root ??= realpathSync(top);
    return root;
  };
  /** The real path of a file, when it is a plain file inside the repository. */
  const plainFile = (path: string): { real: string; size: number } | undefined => {
    if (!repoPathOk(path)) return undefined;
    try {
      const full = join(realRoot(), ...path.split('/'));
      const stat = lstatSync(full);
      if (!stat.isFile()) return undefined;
      const real = realpathSync(full);
      return inside(realRoot(), real) ? { real, size: stat.size } : undefined;
    } catch {
      return undefined;
    }
  };

  return {
    ...(board === '' || board.startsWith('..') ? {} : { board }),
    async documents(globs) {
      const files: SourceFile[] = [];
      let skipped = 0;
      const seen = new Set<string>();
      for (const glob of globs) {
        // A pattern that climbs out or starts at the root of the disk reads nothing.
        const parts = glob.split('/');
        if (
          glob.startsWith('/') ||
          glob.includes('\\') ||
          parts.some((part) => part === '' || part === '.' || part === '..')
        ) {
          skipped += 1;
          continue;
        }
        const match = globPattern(glob);
        const start = walkRoot(glob);
        if (start !== '' && !repoPathOk(start)) continue;
        let entries = 0;
        const walk = (folder: string): void => {
          let names: string[];
          try {
            names = readdirSync(join(realRoot(), ...folder.split('/').filter(Boolean))).sort();
          } catch {
            return;
          }
          for (const name of names) {
            if (entries++ >= WALK_ENTRIES || files.length >= SOURCE_FILES) return;
            if (name.startsWith('.') || SKIPPED.has(name)) continue;
            const path = folder === '' ? name : `${folder}/${name}`;
            let stat: ReturnType<typeof lstatSync>;
            try {
              stat = lstatSync(join(realRoot(), ...path.split('/')));
            } catch {
              continue;
            }
            // A symbolic link is never followed, to a file or a folder.
            if (stat.isSymbolicLink()) continue;
            if (stat.isDirectory()) {
              walk(path);
            } else if (stat.isFile() && match.test(path) && !seen.has(path)) {
              seen.add(path);
              const file = plainFile(path);
              if (file === undefined || file.size > SOURCE_BYTES) {
                skipped += 1;
                continue;
              }
              try {
                files.push({ path, content: readFileSync(file.real, 'utf8') });
              } catch {
                skipped += 1;
              }
            }
          }
        };
        walk(start);
      }
      files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      return { files, skipped };
    },
    async existing(paths) {
      const found = new Set<string>();
      for (const path of paths.slice(0, EXISTS_LIMIT)) {
        if (plainFile(path) !== undefined) found.add(path);
      }
      return found;
    },
  };
}
