/**
 * Workspace mode (D13, 2): one board folder for many projects. A workspace is a folder that
 * holds `workspace.json` and one folder per project key, each in the same format as a repo's
 * `.clara/`. A repository points at its project with a small `.clara.json` at its root:
 *
 *     { "workspace": "../boards", "project": "WEB" }
 *
 * The path is the repository's to choose, relative to it or absolute. Clara follows it only to
 * a folder that already says it is a workspace, and only into the folder of a valid key, so a
 * repository cannot point Clara at anything else on the machine (D15). The workspace can be a
 * git repository of its own, which is how a board of many projects is shared and hosted.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { fail } from '../errors.js';
import { isValidKey } from '../model/ids.js';

export const WORKSPACE_FILE = 'workspace.json';
export const LINK_FILE = '.clara.json';

const workspaceSchema = z.object({
  v: z.literal(1),
  name: z.string().trim().min(1).max(100),
});

/**
 * A path that names another machine: `\\host\share` or `//host/share`, and Windows' device
 * paths (`\\?\`, `\\.\`). Merely looking for a file there makes Windows connect to the host
 * and offer it the user's credentials, before anyone was asked, so a link may not name one.
 */
const REMOTE = /^[\\/]{2}/;

const linkSchema = z.object({
  workspace: z
    .string()
    .trim()
    .min(1)
    .max(4096)
    .refine((path) => !REMOTE.test(path), 'a folder on this machine'),
  project: z.string().refine(isValidKey, 'a project key: 2 to 8 capital letters or digits'),
});

export interface Workspace {
  /** The workspace folder, absolute. */
  dir: string;
  name: string;
}

export interface WorkspaceProject {
  key: string;
  /** The project's board folder, absolute. */
  dir: string;
}

/** Where a repository's `.clara.json` leads. */
export interface WorkspaceLink {
  workspace: Workspace;
  project: string;
  /** The project's board folder inside the workspace, whether it exists yet or not. */
  dir: string;
  /** The link file itself. */
  file: string;
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether `file` exists, refusing a symbolic link: following one, Clara would read or write
 * wherever a cloned repository's link pointed, outside it (D15). `existsSync` follows links and
 * says no to a dangling one, which a write would then create at its target.
 */
function realFile(file: string): boolean {
  let link: boolean;
  try {
    link = lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
  if (link) {
    throw fail(
      'INVALID_PATH',
      `${file} is a symbolic link, which Clara does not follow.`,
      'Replace it with the file itself.',
    );
  }
  return true;
}

/**
 * A folder by its real path. A link is relative, and the system follows `..` from where a
 * folder really is: from a clone reached through a symbolic link (macOS's `/var` is one),
 * a path computed from the link's spelling leads somewhere else.
 */
function real(dir: string): string {
  try {
    return realpathSync.native(dir);
  } catch {
    return resolve(dir);
  }
}

function readJson(file: string, what: string): unknown {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'an error';
    throw fail(
      'STORAGE_ERROR',
      `Clara could not read ${file} (${code}).`,
      'Check that it is a file you can read.',
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('PARSE_ERROR', `${file} is not valid JSON.`, `It should hold ${what}.`);
  }
}

/** Reads the workspace in `dir`, refusing a folder that is not one. */
export function readWorkspace(dir: string): Workspace {
  const at = resolve(dir);
  const file = join(at, WORKSPACE_FILE);
  if (!existsSync(file)) {
    throw fail(
      'NO_BOARD',
      `${at} is not a Clara workspace: it has no ${WORKSPACE_FILE}.`,
      'Make one with `clara init --workspace <folder>` in a repository, or point `.clara.json` at the right folder.',
    );
  }
  const parsed = workspaceSchema.safeParse(readJson(file, '{ "v": 1, "name": "..." }'));
  if (!parsed.success) {
    throw fail(
      'PARSE_ERROR',
      `${file} is not a workspace Clara can read.`,
      'It should hold { "v": 1, "name": "..." }.',
    );
  }
  return { dir: at, name: parsed.data.name };
}

/** The projects in a workspace: each folder named by a valid key that holds a board. */
export function workspaceProjects(workspace: Workspace): WorkspaceProject[] {
  return readdirSync(workspace.dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isValidKey(entry.name))
    .map((entry) => ({ key: entry.name, dir: join(workspace.dir, entry.name) }))
    .filter((project) => existsSync(join(project.dir, 'config.json')))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * Follows the `.clara.json` in `root`, when there is one. A link that is broken, or leads to
 * a folder that is no workspace, is refused rather than ignored: Clara must not quietly make a
 * second board in the repository while the team's is elsewhere.
 */
export function readLink(root: string): WorkspaceLink | undefined {
  const file = join(root, LINK_FILE);
  if (!realFile(file)) return undefined;
  const parsed = linkSchema.safeParse(
    readJson(file, '{ "workspace": "<folder>", "project": "KEY" }'),
  );
  if (!parsed.success) {
    throw fail(
      'PARSE_ERROR',
      `${file} is not a link Clara can follow.`,
      'It should hold { "workspace": "<folder>", "project": "KEY" }, the folder relative to the repository or absolute.',
    );
  }
  const workspace = readWorkspace(resolve(real(root), parsed.data.workspace));
  const dir = join(workspace.dir, parsed.data.project);
  return { workspace, project: parsed.data.project, dir, file };
}

/**
 * Makes the workspace in `dir`, or reads the one already there. A folder that already holds
 * other things is left alone: a workspace starts empty, so Clara never scatters boards
 * among someone's files.
 */
export function ensureWorkspace(
  dir: string,
  name: string,
): { workspace: Workspace; created: boolean } {
  const at = resolve(dir);
  if (existsSync(join(at, WORKSPACE_FILE))) return { workspace: readWorkspace(at), created: false };
  if (existsSync(at)) {
    if (!isDir(at)) {
      throw fail(
        'INVALID_INPUT',
        `${at} is a file, not a folder.`,
        'Name a folder for the workspace.',
      );
    }
    const inside = readdirSync(at).filter((entry) => entry !== '.git' && entry !== '.DS_Store');
    if (inside.length > 0) {
      throw fail(
        'INVALID_INPUT',
        `${at} already holds other files, and is not a Clara workspace.`,
        'Name an empty folder, or a new one, for the workspace.',
      );
    }
  }
  mkdirSync(at, { recursive: true });
  const workspace = { v: 1, name: name.trim().slice(0, 100) || 'workspace' };
  try {
    writeFileSync(join(at, WORKSPACE_FILE), `${JSON.stringify(workspace, null, 2)}\n`, {
      flag: 'wx',
    });
  } catch (error) {
    // Another `clara init` made it a moment ago: join theirs.
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return { workspace: readWorkspace(at), created: false };
    }
    throw error;
  }
  return { workspace: { dir: at, name: workspace.name }, created: true };
}

/**
 * Writes `.clara.json` in `root`, pointing at the project. The path is written relative to
 * the repository, with `/`, so a team whose clones sit side by side shares one file.
 */
export function writeLink(root: string, workspace: Workspace, project: string): string {
  const file = join(root, LINK_FILE);
  realFile(file);
  const path = relative(real(root), real(workspace.dir));
  const shown = path === '' ? '.' : isAbsolute(path) ? path : path.split(sep).join('/');
  writeFileSync(file, `${JSON.stringify({ workspace: shown, project }, null, 2)}\n`);
  return file;
}
