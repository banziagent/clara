/**
 * Terminal colour, written out by hand (D-020). `--color` and `--no-color` decide when given.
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

const code =
  (open: number, close: number) =>
  (on: boolean) =>
  (text: string): string =>
    on && text !== '' ? `\u001b[${open}m${text}\u001b[${close}m` : text;

const STYLES = {
  bold: code(1, 22),
  dim: code(2, 22),
  red: code(31, 39),
  green: code(32, 39),
  yellow: code(33, 39),
  blue: code(34, 39),
  magenta: code(35, 39),
  cyan: code(36, 39),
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
