/**
 * Terminal colour, written out by hand (D-020), and what Clara lets reach the terminal
 * (D-040). `--color` and `--no-color` decide when given.
 * Otherwise colour is on when output goes to a terminal, and off when `NO_COLOR` is set to
 * anything but the empty string, or when output is piped. `FORCE_COLOR` turns it on for a
 * pipe, except `FORCE_COLOR=0` or `false`, which turn it off.
 */

export interface Paint {
  readonly on: boolean;
  bold(text: string): string;
  dim(text: string): string;
  red(text: string): string;
  green(text: string): string;
  yellow(text: string): string;
  blue(text: string): string;
  magenta(text: string): string;
  cyan(text: string): string;
}

/**
 * Whether to colour, from the flag, the environment and the stream. A flag on the command
 * line wins over the environment, and `NO_COLOR` wins over `FORCE_COLOR`.
 */
export function wantsColour(
  env: Record<string, string | undefined>,
  isTTY: boolean,
  flag?: boolean,
): boolean {
  if (flag !== undefined) return flag;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  const force = env.FORCE_COLOR;
  if (force !== undefined) return force !== '0' && force !== 'false';
  if (env.TERM === 'dumb') return false;
  return isTTY;
}

/** The codes that turn each style on and off. These are the only escape codes Clara writes. */
const CODES = {
  bold: [1, 22],
  dim: [2, 22],
  red: [31, 39],
  green: [32, 39],
  yellow: [33, 39],
  blue: [34, 39],
  magenta: [35, 39],
  cyan: [36, 39],
} as const;

const code =
  ([open, close]: readonly [number, number]) =>
  (on: boolean) =>
  (text: string): string =>
    on && text !== '' ? `\u001b[${open}m${text}\u001b[${close}m` : text;

const STYLES = {
  bold: code(CODES.bold),
  dim: code(CODES.dim),
  red: code(CODES.red),
  green: code(CODES.green),
  yellow: code(CODES.yellow),
  blue: code(CODES.blue),
  magenta: code(CODES.magenta),
  cyan: code(CODES.cyan),
};

export function paint(on: boolean): Paint {
  return {
    on,
    bold: STYLES.bold(on),
    dim: STYLES.dim(on),
    red: STYLES.red(on),
    green: STYLES.green(on),
    yellow: STYLES.yellow(on),
    blue: STYLES.blue(on),
    magenta: STYLES.magenta(on),
    cyan: STYLES.cyan(on),
  };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching the escape character is the point
const COLOUR_CODE = /\u001b\[[0-9;]*m/g;

/**
 * The text with every colour code removed, for measuring width. Removing one code can join
 * the text around it into another, as in `ESC[ESC[mm`, so it removes until none is left.
 */
export function plain(text: string): string {
  let out = text;
  while (out.includes('\u001b')) {
    const next = out.replace(COLOUR_CODE, '');
    if (next === out) break;
    out = next;
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// What reaches the terminal
// ---------------------------------------------------------------------------------------
//
// Titles, comments, checkpoints and commands come from files anyone who can push to the
// repository wrote, and from agents. A control character in them is shown, never obeyed:
// an escape sequence could move the cursor and rewrite lines already printed, clear the
// screen, set the window title or write to the clipboard, and a carriage return could print
// over the start of its own line. They are written in caret notation, as `cat -v` writes
// them: ESC as ^[, a carriage return as ^M, DEL as ^?, and C1 controls as <U+009B>.

const OWN_CODES = new Set(Object.values(CODES).flatMap((pair) => pair.map((n) => `\u001b[${n}m`)));

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is found
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is found
const CONTROLS = /\u001b\[[0-9;]*m|[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
// Every control but tab, and the marks that reorder text right to left, which could make a
// command read differently from what runs.
const HIDING =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is found
  /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

function caret(char: string): string {
  const point = char.charCodeAt(0);
  if (point < 0x20) return `^${String.fromCharCode(point + 64)}`;
  if (point === 0x7f) return '^?';
  return `<U+${point.toString(16).toUpperCase().padStart(4, '0')}>`;
}

/**
 * Output made safe for a terminal: Clara's own colour codes, line feeds and tabs are kept,
 * and every other control character is shown in caret notation.
 */
export function forTerminal(text: string): string {
  if (!CONTROL.test(text)) return text;
  return text.replace(CONTROLS, (found) => {
    if (found.length === 1) return caret(found);
    return OWN_CODES.has(found) ? found : `^[${found.slice(1)}`;
  });
}

/**
 * Text a person must read in full before agreeing to it, such as a command to trust: every
 * control character but tab is shown, line feeds and colour codes too, and so are the
 * characters that reorder text right to left.
 */
export function shown(text: string): string {
  return text.replace(HIDING, caret);
}

/**
 * JSON with the characters a terminal could obey written as `\u` escapes. JSON.stringify
 * escapes the C0 controls but writes DEL and the C1 controls as they are; the escaped form is
 * the same JSON value.
 */
export function jsonForTerminal(json: string): string {
  return json.replace(
    /[\u007f-\u009f]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/** How many columns the text takes, ignoring colour codes and counting wide characters twice. */
export function width(text: string): number {
  // Most of what a table holds is printable ASCII, one column a character.
  if (PRINTABLE_ASCII.test(text)) return text.length;
  let columns = 0;
  for (const char of plain(text)) {
    const point = char.codePointAt(0) ?? 0;
    if (point < 32 || (point >= 0x300 && point < 0x370)) continue;
    columns += isWide(point) ? 2 : 1;
  }
  return columns;
}

function isWide(point: number): boolean {
  return (
    (point >= 0x1100 && point <= 0x115f) ||
    (point >= 0x2e80 && point <= 0xa4cf) ||
    (point >= 0xac00 && point <= 0xd7a3) ||
    (point >= 0xf900 && point <= 0xfaff) ||
    (point >= 0xfe30 && point <= 0xfe4f) ||
    (point >= 0xff00 && point <= 0xff60) ||
    (point >= 0xffe0 && point <= 0xffe6) ||
    (point >= 0x1f300 && point <= 0x1faff) ||
    (point >= 0x20000 && point <= 0x3fffd)
  );
}

/** Cuts text to a number of columns, ending in an ellipsis when it was cut. Drops colour. */
export function truncate(text: string, columns: number): string {
  const bare = plain(text);
  if (width(bare) <= columns) return text;
  if (columns <= 1) return columns === 1 ? '…' : '';
  let out = '';
  let used = 0;
  for (const char of bare) {
    const w = width(char);
    if (used + w > columns - 1) break;
    out += char;
    used += w;
  }
  return `${out}…`;
}

/** Pads text with spaces on the right to a number of columns. */
export function pad(text: string, columns: number): string {
  const missing = columns - width(text);
  return missing > 0 ? text + ' '.repeat(missing) : text;
}
