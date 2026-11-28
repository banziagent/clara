// The plugin's session-start hook. Claude Code runs it when a session starts, resumes, is
// cleared or is compacted, and adds what it prints to the session as context.
//
//   node session-start.mjs <command...>     for the plugin: node session-start.mjs npx -y --prefix <plugin> clara
//
// It looks for a Clara board the way `clara` does. Where there is none it prints nothing and
// runs nothing, so a session in any other project costs no time and no download. Where there
// is one it runs `<command...> resume --quiet --as agent:claude` in the folder the session
// started in and prints what that prints: the ticket the agent was working on and its last
// handoff note, or nothing. It also writes `export CLARA_ACTOR=agent:claude` to the file
// Claude Code names in CLAUDE_ENV_FILE, which each Bash command of the session runs first, so a
// `clara` command the agent runs is recorded as the agent's, not the person's. A chat started
// by `clara start` names its actor already and is left as it is. It always exits 0 and never blocks the session; anything that goes
// wrong is one line on standard error, which Claude Code shows only in its debug log.
//
// Plain JavaScript with nothing to install, because it runs before Clara itself does.
// @ts-check
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

/** What `clara` is asked for, after the command this script was given. */
export const RESUME = ['resume', '--quiet', '--as', 'agent:claude'];

/** Who the session's `clara` commands act as, unless something named an actor already. */
export const ACTOR_LINE = 'export CLARA_ACTOR=agent:claude';

/**
 * Writes the actor line to the session's environment file, once, unless the session has an
 * actor or Claude Code named no file. Says whether it wrote it.
 * @param {Record<string, string | undefined>} env
 */
export function rememberActor(env) {
  const file = env.CLAUDE_ENV_FILE;
  if (!file || env.CLARA_ACTOR) return false;
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    // Not there yet: Claude Code makes it, or this does.
  }
  if (text.split(/\r?\n/).includes(ACTOR_LINE)) return false;
  const gap = text === '' || text.endsWith('\n') ? '' : '\n';
  appendFileSync(file, `${gap}${ACTOR_LINE}\n`);
  return true;
}

/** How long Clara gets, a little less than the 20 seconds Claude Code waits for this hook. */
export const LIMIT_MS = 17_000;

/** @param {string} path */
function isDir(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** @param {string} path */
/** A repository's link to its project in a workspace (D-141). */
const LINK = '.clara.json';

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * The main checkout of a linked worktree, from its `.git` file, as `cli/where.ts` finds it.
 * @param {string} root
 */
function mainCheckoutOf(root) {
  let text;
  try {
    text = readFileSync(join(root, '.git'), 'utf8');
  } catch {
    return undefined;
  }
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(text);
  if (!match?.[1]) return undefined;
  const gitDir = resolve(root, match[1]);
  let common;
  try {
    common = readFileSync(join(gitDir, 'commondir'), 'utf8').trim();
  } catch {
    return undefined;
  }
  return dirname(isAbsolute(common) ? common : resolve(gitDir, common));
}

/**
 * Whether a session started in `cwd` works on a Clara board. The same walk as `findBoard` in
 * `cli/where.ts`, and a test holds the two to the same answers: up from `cwd` to the top of
 * the git repository, and inside a linked worktree, the main checkout's board.
 * @param {string} cwd
 */
export function hasBoard(cwd) {
  let dir = resolve(cwd);
  for (;;) {
    const git = join(dir, '.git');
    if (isFile(git)) {
      const main = mainCheckoutOf(dir);
      if (main !== undefined) return isDir(join(main, '.clara')) || isFile(join(main, LINK));
    }
    // A link to a workspace's project is a board, as `findBoard` takes it before `.clara`.
    if (isFile(join(dir, LINK))) return true;
    const board = join(dir, '.clara');
    if (isDir(board) && existsSync(join(board, 'config.json'))) return true;
    if (existsSync(git)) return isDir(board);
    const up = dirname(dir);
    if (up === dir) return isDir(join(resolve(cwd), '.clara'));
    dir = up;
  }
}

/**
 * The folder the session works in: the `cwd` Claude Code sends on standard input, else the
 * project folder it names in the environment, else where this script runs.
 * @param {string} input
 */
export function sessionFolder(input) {
  try {
    const cwd = JSON.parse(input)?.cwd;
    if (typeof cwd === 'string' && cwd !== '') return cwd;
  } catch {
    // Not JSON: fall through.
  }
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

/**
 * On Windows `npx` is a `.cmd` file, which Node starts only through the shell. The words are
 * this script's own and Clara's fixed arguments, never text from the board, so each one that
 * is not plain is quoted for `cmd.exe`.
 * @param {string} command
 * @param {readonly string[]} args
 * @returns {[string, string[], { shell: boolean }]}
 */
function launch(command, args) {
  if (process.platform !== 'win32' || /[\\/]/.test(command)) {
    return [command, [...args], { shell: false }];
  }
  const word = (/** @type {string} */ text) =>
    /^[\w.:@=/\\-]+$/.test(text) ? text : `"${text.replaceAll('"', '""')}"`;
  return [[command, ...args].map(word).join(' '), [], { shell: true }];
}

/**
 * Runs the command and gives back what it printed, or why it printed nothing.
 * @param {readonly string[]} command
 * @param {string} cwd
 * @returns {Promise<{ ok: true, out: string } | { ok: false, why: string }>}
 */
export function run(command, cwd, limit = LIMIT_MS) {
  const [file, ...rest] = command;
  if (file === undefined) return Promise.resolve({ ok: false, why: 'no command was given' });
  const [name, args, options] = launch(file, [...rest, ...RESUME]);
  return new Promise((done) => {
    const child = spawn(name, args, {
      ...options,
      cwd,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    /** @type {Buffer[]} */
    const out = [];
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      done({ ok: false, why: `\`${command.join(' ')} resume\` took longer than ${limit} ms` });
    }, limit);
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => {
      err += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      done({ ok: false, why: `could not start \`${file}\`: ${error.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) done({ ok: true, out: Buffer.concat(out).toString('utf8') });
      else
        done({ ok: false, why: `\`${command.join(' ')} resume\` exited ${code}: ${err.trim()}` });
    });
  });
}

/** @returns {Promise<string>} */
function readInput() {
  if (process.stdin.isTTY) return Promise.resolve('');
  return new Promise((done) => {
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      text += chunk;
    });
    process.stdin.on('end', () => done(text));
    process.stdin.on('error', () => done(text));
  });
}

async function main() {
  const cwd = sessionFolder(await readInput());
  if (!hasBoard(cwd)) return;
  try {
    rememberActor(process.env);
  } catch (error) {
    process.stderr.write(`clara: no actor for the session: ${error?.message ?? error}\n`);
  }
  const result = await run(process.argv.slice(2), cwd);
  if ('out' in result) process.stdout.write(result.out);
  else process.stderr.write(`clara: no session note: ${result.why.split('\n')[0]}\n`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main().then(
    () => process.exit(0),
    (error) => {
      process.stderr.write(`clara: no session note: ${error?.message ?? error}\n`);
      process.exit(0);
    },
  );
}
