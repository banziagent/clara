/**
 * Path safety for every storage adapter (D15). A board path is relative, uses forward
 * slashes, and can never name anything outside the board or inside its private folders.
 */
import { fail } from '../errors.js';

const MAX_PATH = 512;
const MAX_SEGMENT = 200;
/** Characters no supported file system or URL scheme handles safely in a name. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused here
const BAD_CHARS = /[\u0000-\u001f\u007f<>:"|?*\\]/;
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
/** Folders that belong to one machine and never travel through the storage interface. */
const PRIVATE = new Set(['.local', '.cache', '.git']);

function reason(path: string): string | undefined {
  if (typeof path !== 'string' || path.length === 0) return 'it is empty';
  if (path.length > MAX_PATH) return 'it is too long';
  if (path.startsWith('/')) return 'it is absolute';
  if (BAD_CHARS.test(path)) return 'it contains a character that is not allowed in file names';
  const segments = path.split('/');
  for (const segment of segments) {
    if (segment === '') return 'it has an empty segment';
    if (segment === '.' || segment === '..') return 'it steps outside the board';
    if (segment.length > MAX_SEGMENT) return 'one of its names is too long';
    if (segment.endsWith('.') || segment.endsWith(' ') || segment.startsWith(' ')) {
      return 'one of its names starts or ends with a space or ends with a dot';
    }
    if (DEVICE.test(segment)) return 'it uses a name that Windows reserves';
  }
  if (PRIVATE.has((segments[0] as string).toLowerCase())) {
    return 'it points into a private folder';
  }
  return undefined;
}

export function isSafePath(path: string): boolean {
  return reason(path) === undefined;
}

/** Returns the path unchanged, or throws `INVALID_PATH` saying why. */
export function assertSafePath(path: string): string {
  const why = reason(path);
  if (why === undefined) return path;
  throw fail(
    'INVALID_PATH',
    `"${String(path).slice(0, 80)}" is not a valid board path: ${why}.`,
    'Board paths are relative, use forward slashes and stay inside the .clara folder, such as tickets/GEN-12.md.',
  );
}

/**
 * Validates a folder prefix for `list`. The empty string means the whole board. A trailing
 * slash is accepted and ignored.
 */
export function assertSafePrefix(prefix: string): string {
  const trimmed = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  if (trimmed === '') return '';
  return assertSafePath(trimmed);
}

/** True when `path` is the folder `prefix` itself or lies under it. */
export function isUnder(path: string, prefix: string): boolean {
  return prefix === '' || path === prefix || path.startsWith(`${prefix}/`);
}

/** Keys of the local store follow the same rules, minus the private-folder check. */
export function assertSafeKey(key: string): string {
  const why = reason(`x/${key}`);
  if (why === undefined) return key;
  throw fail(
    'INVALID_PATH',
    `"${String(key).slice(0, 80)}" is not a valid local key: ${why}.`,
    'Local keys are relative paths with forward slashes, such as undo/0001.json.',
  );
}
