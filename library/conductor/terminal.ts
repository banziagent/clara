/**
 * Opening a chat in a terminal from the board (D-159, D-172). The board's Start button asks for
 * `session.open`; `clara serve` routes it here, which checks it like the plain operation and
 * then has a terminal run `clara start` in the project: on macOS, Terminal (or iTerm, when serve
 * runs in iTerm); on Linux, the first of x-terminal-emulator, gnome-terminal, konsole and xterm
 * on the PATH; on Windows, a new console through `start`.
 *
 * What runs is fixed: this machine's own Clara, `start`, and the ticket id, agent, model and
 * effort the operation checked against their lists and patterns. They reach `osascript` as
 * arguments, never as part of the script, and the shell line quotes every word. On Linux each
 * word is its own argument to a fixed `sh -c` script, so no shell reads them. On Windows, where
 * `cmd` reads the line, a word with a character `cmd` treats specially opens nothing. Nothing a
 * ticket says and nothing the page sends can become a command. Stopping the chat stays in the
 * terminal.
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { ChatAgent } from '../model/types.js';
import { sessionOpen } from '../ops/chats.js';
import type { Result, Session } from '../ops/engine.js';
import { execute } from '../ops/engine.js';

/** A program and its first arguments, as `clara` runs itself. */
export interface Program {
  command: string;
  args: readonly string[];
}

/** Runs a program to its end; resolves with its exit code. */
export type Spawner = (command: string, args: readonly string[]) => Promise<number>;

export interface TerminalOptions {
  /** The project the chat opens in. */
  root: string;
  /** This machine's own Clara. */
  self: Program;
  /**
   * The CLARA_HOME serve runs with, when one is set: a new terminal does not inherit serve's
   * environment, and the chat must keep its trust and worktrees where serve does.
   */
  home?: string;
  /** Default: this machine's. */
  platform?: NodeJS.Platform;
  /** Which terminal serve runs in, from TERM_PROGRAM: iTerm opens in iTerm. */
  terminal?: string;
  /** Default: runs it with no shell and waits for it. Used for `osascript` on macOS. */
  spawn?: Spawner;
  /**
   * Starts a terminal and lets it run on: resolves with 0 once it started, else not 0. Used on
   * Linux and Windows, where the terminal's own process lasts as long as the chat. Default:
   * starts it detached, with no shell.
   */
  launch?: Launcher;
  /** Whether a program is on the PATH. Default: looks through PATH. */
  has?: (command: string) => boolean;
  /** Default: this process's. Read for PATH and, on Windows, given to the new console. */
  env?: NodeJS.ProcessEnv;
}

/** Starts a program without waiting for it; resolves with 0 once it runs. */
export type Launcher = (
  command: string,
  args: readonly string[],
  options: { env?: NodeJS.ProcessEnv; verbatim?: boolean },
) => Promise<number>;

type Opened = {
  id: string;
  agent: ChatAgent;
  model?: string;
  effort?: string;
  command: string;
  opened: boolean;
  note?: string;
};

/** A word for a POSIX shell: kept as it is when plain, else in single quotes. */
export function shellQuote(word: string): string {
  return /^[A-Za-z0-9_./:@%+=,-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}

const TERMINAL = [
  'on run argv',
  'tell application "Terminal"',
  'activate',
  'do script "cd " & quoted form of (item 1 of argv) & " && " & (item 2 of argv)',
  'end tell',
  'end run',
];

const ITERM = [
  'on run argv',
  'tell application "iTerm"',
  'activate',
  'set made to (create window with default profile)',
  'tell current session of made to write text "cd " & quoted form of (item 1 of argv) & " && " & (item 2 of argv)',
  'end tell',
  'end run',
];

function spawnAndWait(command: string, args: readonly string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = nodeSpawn(command, [...args], { stdio: 'ignore', shell: false });
    child.once('error', () => resolve(-1));
    child.once('exit', (code) => resolve(code ?? -1));
  });
}

function launchDetached(
  command: string,
  args: readonly string[],
  options: { env?: NodeJS.ProcessEnv; verbatim?: boolean },
): Promise<number> {
  return new Promise((resolve) => {
    const child = nodeSpawn(command, [...args], {
      stdio: 'ignore',
      shell: false,
      detached: true,
      ...(options.env !== undefined && { env: options.env }),
      ...(options.verbatim === true && { windowsVerbatimArguments: true }),
    });
    child.once('error', () => resolve(-1));
    child.once('spawn', () => {
      child.unref();
      resolve(0);
    });
  });
}

function onPath(env: NodeJS.ProcessEnv): (command: string) => boolean {
  return (command) =>
    (env.PATH ?? '')
      .split(delimiter)
      .filter((dir) => dir !== '')
      .some((dir) => {
        try {
          accessSync(join(dir, command), constants.X_OK);
          return true;
        } catch {
          return false;
        }
      });
}

/**
 * The fixed script a Linux terminal runs: into the project, then the words after it as one
 * command, then a shell, so the terminal stays open when the chat ends.
 */
export const LINUX_SCRIPT =
  'cd "$1" || exit 1; shift; "$@"; [ -n "$SHELL" ] || SHELL=/bin/sh; exec "$SHELL"';

/** The Linux terminals tried, in order, and how each is told to run a command. */
export const LINUX_TERMINALS: readonly { command: string; run: readonly string[] }[] = [
  { command: 'x-terminal-emulator', run: ['-e'] },
  { command: 'gnome-terminal', run: ['--'] },
  { command: 'konsole', run: ['-e'] },
  { command: 'xterm', run: ['-e'] },
];

/** Characters `cmd` reads as more than a letter of a word: none may reach it. */
const CMD_SPECIAL = /["&|<>^%!()\r\n]/;

/** The words of `clara start` for a checked ticket, as separate words. */
export function startWords(
  self: Program,
  id: string,
  model?: string,
  effort?: string,
  agent: ChatAgent = 'claude',
): string[] {
  return [
    self.command,
    ...self.args,
    'start',
    id,
    ...(agent === 'claude' ? [] : ['--agent', agent]),
    ...(model === undefined ? [] : ['--model', model]),
    ...(effort === undefined ? [] : ['--effort', effort]),
  ];
}

/** What the terminal runs for what `session.open` checked: `clara refine` or `clara start`. */
function openWords(
  self: Program,
  value: { id: string; agent: ChatAgent; model?: string; effort?: string; refine?: boolean },
): string[] {
  if (value.refine === true) {
    return [
      self.command,
      ...self.args,
      'refine',
      value.id,
      ...(value.model === undefined ? [] : ['--model', value.model]),
    ];
  }
  return startWords(self, value.id, value.model, value.effort, value.agent);
}

/**
 * The words of `clara start` for a checked ticket, agent, model and effort, in this machine's
 * Clara.
 */
export function startLine(
  self: Program,
  id: string,
  model?: string,
  effort?: string,
  home?: string,
  agent: ChatAgent = 'claude',
): string {
  const words = startWords(self, id, model, effort, agent).map(shellQuote).join(' ');
  return home === undefined ? words : `CLARA_HOME=${shellQuote(home)} ${words}`;
}

/** The opener `clara serve` gives its server for `session.open`. */
export function terminalOpener(options: TerminalOptions) {
  const platform = options.platform ?? process.platform;
  const spawn = options.spawn ?? spawnAndWait;
  const launch = options.launch ?? launchDetached;
  const env = options.env ?? process.env;
  const has = options.has ?? onPath(env);
  return async (
    caller: { session: Session; actor: string },
    input: unknown,
  ): Promise<Result<Opened>> => {
    // The plain operation checks the caller, the ticket and every word first.
    const result = await execute(sessionOpen, caller.session, caller.actor, input);
    const { id } = result.value;
    const what = result.value.refine === true ? `clara refine on ${id}` : `the chat on ${id}`;
    const words = openWords(options.self, result.value);
    const said = (opened: boolean, note: string) => ({
      ...result,
      value: { ...result.value, opened, note },
    });
    if (platform === 'linux') {
      const terminal = LINUX_TERMINALS.find((candidate) => has(candidate.command));
      if (terminal === undefined) {
        return said(
          false,
          'No terminal was found to open (x-terminal-emulator, gnome-terminal, konsole or xterm). Run the command in the project instead.',
        );
      }
      const code = await launch(
        terminal.command,
        [
          ...terminal.run,
          'sh',
          '-c',
          LINUX_SCRIPT,
          'sh',
          options.root,
          ...(options.home === undefined ? [] : ['env', `CLARA_HOME=${options.home}`]),
          ...words,
        ],
        {},
      );
      return code === 0
        ? said(true, `Opened ${terminal.command} with ${what}.`)
        : said(
            false,
            `${terminal.command} could not be opened. Run the command in the project instead.`,
          );
    }
    if (platform === 'win32') {
      if ([options.root, ...words].some((word) => CMD_SPECIAL.test(word))) {
        return said(
          false,
          'The project or Clara sits in a folder whose name a console cannot be given safely. Run the command in the project instead.',
        );
      }
      const quoted = (word: string) => `"${word}"`;
      const line = `start "Clara" /D ${quoted(options.root)} cmd /k ${words.map(quoted).join(' ')}`;
      const code = await launch('cmd.exe', ['/d', '/c', line], {
        verbatim: true,
        env: options.home === undefined ? env : { ...env, CLARA_HOME: options.home },
      });
      return code === 0
        ? said(true, `Opened a console with ${what}.`)
        : said(false, 'A console could not be opened. Run the command in the project instead.');
    }
    if (platform !== 'darwin') {
      return said(
        false,
        'Opening a terminal from the board works on macOS, Linux and Windows. Run the command in the project instead.',
      );
    }
    const quoted = words.map(shellQuote).join(' ');
    const line =
      options.home === undefined ? quoted : `CLARA_HOME=${shellQuote(options.home)} ${quoted}`;
    const iterm = options.terminal === 'iTerm.app';
    const script = (iterm ? ITERM : TERMINAL).flatMap((part) => ['-e', part]);
    const code = await spawn('osascript', [...script, options.root, line]);
    const app = iterm ? 'iTerm' : 'Terminal';
    return {
      ...result,
      value:
        code === 0
          ? { ...result.value, opened: true, note: `Opened ${app} with ${what}.` }
          : {
              ...result.value,
              opened: false,
              note: `${app} could not be opened. Run the command in the project instead.`,
            },
    };
  };
}
