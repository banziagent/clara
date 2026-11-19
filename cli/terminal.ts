/**
 * The whole terminal, for the live views (`clara board --watch`, `clara top`). A view draws
 * into the terminal's alternate screen, so the scrollback a person had is there again when it
 * ends, and the cursor is hidden while it draws. Keys are read one at a time, in raw mode, so q
 * quits without Enter. Everything is put back when the screen closes, however the view ended:
 * `close` is called from a `finally`, and calling it twice does nothing.
 *
 * The streams are interfaces, not Node's own types, so a test can hand in fake ones and read
 * back every code written.
 */
import { forTerminal } from './colour.js';

/** The keyboard: a TTY read stream, or a fake one. */
export interface TerminalInput {
  readonly isTTY?: boolean;
  setRawMode?(on: boolean): unknown;
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  off(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  resume(): unknown;
  pause(): unknown;
}

/** The screen: a TTY write stream, or a fake one. */
export interface TerminalOutput {
  readonly isTTY?: boolean;
  readonly columns?: number;
  readonly rows?: number;
  write(text: string): unknown;
  on(event: 'resize', listener: () => void): unknown;
  off(event: 'resize', listener: () => void): unknown;
}

export interface ScreenHandlers {
  /** A key, or the few bytes one key sends, such as an arrow's escape sequence. */
  key?(key: string): void;
  /** The window changed size; `columns` and `rows` say the new one. */
  resize?(): void;
}

export interface Screen {
  readonly columns: number;
  readonly rows: number;
  /** Draws these lines from the top, over what was there. They must fit already. */
  draw(lines: readonly string[]): void;
  /** Puts the terminal back as it was. Safe to call more than once. */
  close(): void;
}

/** The codes the screen writes, named, so the tests can look for them. */
export const CODES = {
  enter: '\u001b[?1049h',
  leave: '\u001b[?1049l',
  hideCursor: '\u001b[?25l',
  showCursor: '\u001b[?25h',
  home: '\u001b[H',
  clearLine: '\u001b[2K',
  clearBelow: '\u001b[J',
} as const;

/** Used when the terminal does not say its size. */
const DEFAULT_COLUMNS = 80;
const DEFAULT_ROWS = 24;

/** q, or Ctrl-C and Ctrl-D, which arrive as keys in raw mode rather than as signals. */
export function isQuit(key: string): boolean {
  return key === 'q' || key === 'Q' || key.includes('\u0003') || key.includes('\u0004');
}

/** Whether the output is a terminal Clara can draw on. */
export function isTerminal(output: unknown): output is TerminalOutput {
  return (
    typeof output === 'object' &&
    output !== null &&
    (output as TerminalOutput).isTTY === true &&
    typeof (output as TerminalOutput).write === 'function' &&
    typeof (output as TerminalOutput).on === 'function'
  );
}

/**
 * Takes over the terminal: the alternate screen, no cursor and, when `input` is a terminal,
 * raw keys. Every line drawn is made safe with `forTerminal` first, so a title on the board
 * can never move the cursor or clear the screen.
 */
export function openScreen(
  input: TerminalInput | undefined,
  output: TerminalOutput,
  handlers: ScreenHandlers = {},
): Screen {
  const keys = input?.isTTY === true && typeof input.setRawMode === 'function' ? input : undefined;
  let open = true;
  const onData = (chunk: Buffer | string): void => {
    if (open) handlers.key?.(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
  };
  const onResize = (): void => {
    if (open) handlers.resize?.();
  };

  output.write(`${CODES.enter}${CODES.hideCursor}${CODES.home}${CODES.clearBelow}`);
  output.on('resize', onResize);
  if (keys !== undefined) {
    keys.setRawMode?.(true);
    keys.on('data', onData);
    keys.resume();
  }

  const rowsNow = (): number =>
    output.rows !== undefined && output.rows > 0 ? output.rows : DEFAULT_ROWS;

  return {
    get columns() {
      return output.columns !== undefined && output.columns > 0 ? output.columns : DEFAULT_COLUMNS;
    },
    get rows() {
      return rowsNow();
    },
    draw(lines) {
      if (!open) return;
      const rows = rowsNow();
      const shown = lines.slice(0, rows);
      // Each line is cleared as it is written, all in one write, so nothing flickers. Below
      // the last line the rest is cleared from the start of the next row: clearing from the
      // end of a line that fills the width would take its last character on some terminals.
      let text = CODES.home + shown.map((line) => CODES.clearLine + forTerminal(line)).join('\r\n');
      if (shown.length < rows) text += `\r\n${CODES.clearBelow}`;
      output.write(text);
    },
    close() {
      if (!open) return;
      open = false;
      output.off('resize', onResize);
      if (keys !== undefined) {
        keys.off('data', onData);
        keys.setRawMode?.(false);
        // Paused, the input no longer holds the process open.
        keys.pause();
      }
      output.write(`${CODES.showCursor}${CODES.leave}`);
    },
  };
}
