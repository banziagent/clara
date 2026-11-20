/**
 * Attachments (D14): images pasted into a ticket, kept beside the board under
 * `attachments/<TICKET-ID>/<name>` (docs/FORMAT.md). Everything here is pure, so the
 * operation, the servers and the web app check a file the same way.
 *
 * An attachment is only ever an image of a type a browser shows without running anything:
 * PNG, JPEG, GIF or WebP, told by the bytes the file starts with, never by its name or by a
 * type a client claims. SVG is refused on purpose: it is XML that can carry script.
 */
import { isTicketId, slugify } from './ids.js';

/** The folder attachments live in, one folder per ticket. */
export const ATTACHMENTS_DIR = 'attachments';

/** The most bytes one attachment may have: 3 MiB. In base64 inside JSON that is just over 4 MiB. */
export const ATTACHMENT_LIMIT = 3 * 1024 * 1024;

/** The types Clara stores, with the extension each is saved with. */
export const IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
} as const;

export type ImageType = keyof typeof IMAGE_TYPES;

/** The longest name part an attachment keeps from the file it came from. */
const NAME_LENGTH = 60;

/**
 * A stored attachment's name: a lower-case slug and the extension of its type. It has no dots
 * but the one before the extension, and never spells a name Windows keeps for a device.
 */
export const ATTACHMENT_NAME =
  /^(?!(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\.)[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?\.(?:png|jpg|gif|webp)$/;

/** A reference to an attachment as ticket text holds one: `attachments/GEN-12/shot.png`. */
export const ATTACHMENT_REF =
  /^attachments\/([A-Z][A-Z0-9]{1,7}-[1-9][0-9]{0,8})\/([a-z0-9][a-z0-9-]*\.(?:png|jpg|gif|webp))$/;

function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0): boolean {
  if (bytes.length < at + prefix.length) return false;
  return prefix.every((byte, index) => bytes[at + index] === byte);
}

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

/** The image type the bytes are, read from their first bytes, or undefined for anything else. */
export function sniffImage(bytes: Uint8Array): ImageType | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) {
    return 'image/gif';
  }
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  return undefined;
}

export function isAttachmentName(name: string): boolean {
  return ATTACHMENT_NAME.test(name);
}

/** The path an attachment lives at inside `.clara`, for an id and a name already checked. */
export function attachmentPath(id: string, name: string): string {
  return `${ATTACHMENTS_DIR}/${id}/${name}`;
}

/** The ticket id and name a reference names, when it is one: `attachments/GEN-12/shot.png`. */
export function attachmentRef(text: string): { id: string; name: string } | undefined {
  const match = ATTACHMENT_REF.exec(text);
  if (match === null) return undefined;
  const [, id, name] = match as unknown as [string, string, string];
  return isTicketId(id) && isAttachmentName(name) ? { id, name } : undefined;
}

/**
 * The name an attachment is saved under: the slug of the file's own name without its
 * extension, or `image` when nothing of it is left, with the extension of the type the bytes
 * are. A name already taken, in any case, gets `-2`, `-3` and so on, so nothing is overwritten.
 */
export function attachmentName(
  original: string,
  type: ImageType,
  taken: Iterable<string> = [],
): string {
  const base = original.split(/[\\/]/).at(-1) ?? '';
  const stem = base.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  let slug = slugify(stem, NAME_LENGTH) || 'image';
  if (/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(slug)) slug = `image-${slug}`;
  const extension = IMAGE_TYPES[type];
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  let name = `${slug}.${extension}`;
  for (let n = 2; used.has(name); n += 1) name = `${slug}-${n}.${extension}`;
  return name;
}

/**
 * The Markdown that shows an attachment. The alt text is the name without its extension,
 * which is a slug, so nothing in it needs escaping.
 */
export function attachmentMarkdown(path: string): string {
  const name = path.split('/').at(-1) ?? path;
  return `![${name.replace(/\.[a-z]+$/, '')}](${path})`;
}
