/**
 * How Clara starts a program without a shell, on every system (D-114).
 *
 * On Windows an agent installed with npm is a `.cmd` script, such as `codex.cmd`, and Windows
 * runs one only through cmd.exe: Node refuses to start it directly (CVE-2024-27980), and a
 * program started by name finds only `.com` and `.exe` files. So on Windows the program is
 * looked up on `PATH` the way a shell looks, and a `.cmd` or `.bat` it finds is started through
 * cmd.exe with every word escaped as cmd.exe reads it, so no character in a word, `&`, `|`,
 * `%` or a quote, does anything but stand for itself. Elsewhere, and for any other program,
 * nothing changes.
 */
import fs from 'node:fs';
import { posix, win32 } from 'node:path';

/** What to start: the program, its words, and whether they are already escaped for cmd.exe. */
export interface Launch {
  command: string;
  args: string[];
  /** Set when the words are passed as they are, already escaped for cmd.exe. */
  windowsVerbatimArguments?: boolean;
}

type Env = Readonly<Record<string, string | undefined>>;

/**
 * A variable as a program started with `env` reads it. Windows reads a name in any case, and
 * when two names differ only in case Node passes the first in sorted order and drops the other,
 * so `{ ...process.env, Path: dir }` on a machine whose variable is `PATH` leaves `PATH` as it
 * was. Looking any other way would find a program the agent never sees.
 */
export function envValue(
  env: Env,
  name: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform !== 'win32') return env[name];
  const upper = name.toUpperCase();
  const first = Object.keys(env)
    .filter((key) => key.toUpperCase() === upper && env[key] !== undefined)
    .sort()[0];
  return first === undefined ? undefined : env[first];
}

/** Whether a path is a file this system could start. */
export type Runnable = (path: string) => boolean;

const runnableHere: Runnable = (path) => {
  try {
    fs.accessSync(path, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
    return fs.statSync(path).isFile();
  } catch {
    return false;
  }
};

/**
 * Where `program` is: itself when it is a path, else the first match on `PATH`. On Windows a
 * name without an extension is tried only with each of `PATHEXT`'s, in each folder in turn, as
 * cmd.exe tries them: npm puts a shell script called just `codex` beside `codex.cmd`, and
 * Windows cannot start it. The folder a command runs in is never searched, as cmd.exe would
 * search it first: a worktree is the agent's to write in.
 */
export function locate(
  program: string,
  env: Env,
  platform: NodeJS.Platform = process.platform,
  runnable: Runnable = runnableHere,
): string | undefined {
  const windows = platform === 'win32';
  const path = windows ? win32 : posix;
  const listed = (envValue(env, 'PATHEXT', platform) ?? '').split(';').filter((ext) => ext !== '');
  const pathext = listed.length > 0 ? listed : ['.COM', '.EXE', '.BAT', '.CMD'];
  const extensions = !windows ? [''] : path.extname(program) === '' ? pathext : ['', ...pathext];
  const tryIn = (base: string) =>
    extensions.map((ext) => base + ext.toLowerCase()).find((path) => runnable(path));
  if (path.isAbsolute(program) || program.includes('/') || (windows && program.includes('\\'))) {
    return tryIn(program);
  }
  const dirs = envValue(env, 'PATH', platform) ?? '';
  for (const dir of dirs.split(path.delimiter)) {
    if (dir === '') continue;
    const found = tryIn(path.join(dir, program));
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The characters cmd.exe gives a meaning to, each escaped with a caret. */
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/**
 * One word for cmd.exe running a `.cmd` script: quoted for the program's own reading of its
 * command line, then every special character caret-escaped twice, once for cmd.exe and once for
 * the script's own pass over `%*`. A line break cannot be escaped at all, so it is refused.
 */
export function cmdArgument(word: string): string {
  if (/[\r\n\0]/.test(word)) {
    throw new Error(
      'Windows cannot pass a word with a line break to a .cmd or .bat program. In a custom command, give the prompt as {prompt_file} instead of {prompt}.',
    );
  }
  let quoted = word
    // Backslashes before a quote are doubled, and the quote escaped.
    .replace(/(\\*)"/g, '$1$1\\"')
    // Backslashes at the end are doubled, since a quote follows them.
    .replace(/(\\*)$/, '$1$1');
  quoted = `"${quoted}"`;
  return quoted.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
}

/** The script's own path for cmd.exe, each special character escaped once. */
export const cmdCommand = (path: string): string => path.replace(CMD_META, '^$1');

/** How to start `command` with `args` here, without a shell of the person's. */
export function launch(
  command: string,
  args: readonly string[],
  env: Env,
  platform: NodeJS.Platform = process.platform,
  runnable: Runnable = runnableHere,
): Launch {
  if (platform !== 'win32') return { command, args: [...args] };
  const found = locate(command, env, platform, runnable);
  if (found === undefined || !/\.(?:cmd|bat)$/i.test(found)) {
    return { command: found ?? command, args: [...args] };
  }
  const line = [cmdCommand(found), ...args.map(cmdArgument)].join(' ');
  return {
    command: envValue(env, 'ComSpec', platform) ?? 'cmd.exe',
    // /d skips the AutoRun commands of the registry; /s with the outer quotes keeps the line
    // exactly as written.
    args: ['/d', '/s', '/c', `"${line}"`],
    windowsVerbatimArguments: true,
  };
}
