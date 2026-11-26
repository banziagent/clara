/**
 * Opening a chat in a terminal from the board (D-159). The board's Start button asks for
 * `session.open`; `clara serve` routes it here, which checks it like the plain operation and
 * then, on macOS, has Terminal (or iTerm, when serve runs in iTerm) run `clara start` in the
 * project.
 *
 * What runs is fixed: this machine's own Clara, `start`, and the ticket id, agent, model and
 * effort the operation checked against their lists and patterns. They reach `osascript` as arguments, never as
 * part of the script, and the shell line quotes every word, so nothing a ticket says and
 * nothing the page sends can become a command. Stopping the chat stays in the terminal.
 */
import { spawn as nodeSpawn } from 'node:child_process';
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
  /** Default: runs it with no shell and waits for it. */
  spawn?: Spawner;
}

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
  const words = [
    self.command,
    ...self.args,
    'start',
    id,
    ...(agent === 'claude' ? [] : ['--agent', agent]),
    ...(model === undefined ? [] : ['--model', model]),
    ...(effort === undefined ? [] : ['--effort', effort]),
  ]
    .map(shellQuote)
    .join(' ');
  return home === undefined ? words : `CLARA_HOME=${shellQuote(home)} ${words}`;
}

/** The opener `clara serve` gives its server for `session.open`. */
export function terminalOpener(options: TerminalOptions) {
  const platform = options.platform ?? process.platform;
  const spawn = options.spawn ?? spawnAndWait;
  return async (
    caller: { session: Session; actor: string },
    input: unknown,
  ): Promise<Result<Opened>> => {
    // The plain operation checks the caller, the ticket and every word first.
    const result = await execute(sessionOpen, caller.session, caller.actor, input);
    if (platform !== 'darwin') {
      return {
        ...result,
        value: {
          ...result.value,
          note: 'Opening a terminal from the board works on macOS. Run the command in the project instead.',
        },
      };
    }
    const { id, agent, model, effort } = result.value;
    const line = startLine(options.self, id, model, effort, options.home, agent);
    const iterm = options.terminal === 'iTerm.app';
    const script = (iterm ? ITERM : TERMINAL).flatMap((part) => ['-e', part]);
    const code = await spawn('osascript', [...script, options.root, line]);
    const app = iterm ? 'iTerm' : 'Terminal';
    return {
      ...result,
      value:
        code === 0
          ? { ...result.value, opened: true, note: `Opened ${app} with the chat on ${id}.` }
          : {
              ...result.value,
              opened: false,
              note: `${app} could not be opened. Run the command in the project instead.`,
            },
    };
  };
}
