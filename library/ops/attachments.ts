/**
 * Attachments (D14): an image pasted or dropped into a ticket, or attached from the command
 * line, is stored as its own file under `attachments/<TICKET-ID>/` and shown in the ticket's
 * text by a Markdown image that points at it.
 */
import { z } from 'zod';
import { fail } from '../errors.js';
import {
  ATTACHMENT_LIMIT,
  ATTACHMENTS_DIR,
  attachmentMarkdown,
  attachmentName,
  attachmentPath,
  IMAGE_TYPES,
  type ImageType,
  isAttachmentName,
  sniffImage,
} from '../model/attachments.js';
import { isTicketId } from '../model/ids.js';
import { assertSafePath } from '../storage/paths.js';
import type { Storage } from '../storage/types.js';
import { idIn } from './common.js';
import { defineOperation } from './define.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
/** Agents reach this through `clara attach`; MCP has no way to carry a file's bytes well. */
const NO_MCP = ['cli', 'rest', 'sdk'] as const;

/** The longest base64 text the limit allows: four characters for every three bytes. */
const BASE64_LIMIT = Math.ceil(ATTACHMENT_LIMIT / 3) * 4;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const KB = 1024;
const MB = 1024 * KB;
const LIMIT_TEXT = `${ATTACHMENT_LIMIT / MB} MB`;

function sizeText(bytes: number): string {
  return bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.ceil(bytes / KB)} KB`;
}

/** The bytes base64 text stands for. `atob` is in every runtime Clara runs in. */
function decode(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

const TYPES = Object.keys(IMAGE_TYPES) as [
  keyof typeof IMAGE_TYPES,
  ...(keyof typeof IMAGE_TYPES)[],
];

export const attachmentAdd = defineOperation({
  name: 'attachment.add',
  title: 'Attach an image to a ticket',
  description: `Stores a PNG, JPEG, GIF or WebP image of at most ${LIMIT_TEXT} under attachments/<ticket id>/ and returns the Markdown that shows it, for the ticket's description or a comment. The type is read from the bytes, never from the name; SVG and every other type is refused. A name already taken gets -2, -3 and so on.`,
  input: z.strictObject({
    id: idIn,
    name: z
      .string()
      .trim()
      .min(1, 'must not be empty')
      .max(200, 'must be at most 200 characters')
      .describe(
        "The file's own name, such as Screen Shot.png. Clara saves it as a slug of that name.",
      ),
    data: z
      .string()
      .min(1, 'must not be empty')
      .max(BASE64_LIMIT, `must be an image of at most ${LIMIT_TEXT}`)
      .regex(BASE64, 'must be the file in base64')
      .describe("The file's bytes in base64."),
  }),
  output: z.object({
    ticket: z.string(),
    name: z.string(),
    path: z.string().describe('Where the file is, inside .clara: attachments/GEN-12/shot.png.'),
    type: z.enum(TYPES),
    size: z.number().int(),
    markdown: z.string().describe('The Markdown that shows the image: ![shot](attachments/…).'),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  // Undo puts text back, and an attachment is not text. Taking the file away would also break
  // every comment that shows it, which no undo can take back.
  undoable: false,
  async run(tx, input) {
    const ticket = tx.ticket(input.id);
    const bytes = decode(input.data);
    if (bytes.length > ATTACHMENT_LIMIT) {
      throw fail(
        'INVALID_INPUT',
        `The image is ${sizeText(bytes.length)}, and an attachment can be at most ${LIMIT_TEXT}.`,
        'Make it smaller, such as by cropping it or saving it as a JPEG, and attach it again.',
        { size: bytes.length, limit: ATTACHMENT_LIMIT },
      );
    }
    const type = sniffImage(bytes);
    if (type === undefined) {
      throw fail(
        'INVALID_INPUT',
        `${input.name} is not a PNG, JPEG, GIF or WebP image.`,
        'Attach the image as one of those types. SVG is not taken, because it can carry script.',
        { name: input.name },
      );
    }
    const folder = `${ATTACHMENTS_DIR}/${ticket.id}`;
    const taken = (await tx.storage.list(folder)).map((entry) =>
      entry.path.slice(folder.length + 1),
    );
    const name = attachmentName(input.name, type, taken);
    const path = assertSafePath(attachmentPath(ticket.id, name));
    tx.writeBytes(path, bytes);
    tx.emit('attached', {
      ticket: ticket.id,
      data: { name, path, type, size: bytes.length },
    });
    return {
      ticket: ticket.id,
      name,
      path,
      type,
      size: bytes.length,
      markdown: attachmentMarkdown(path),
    };
  },
});

/**
 * An attachment's bytes and type, for a server to send. The id and name are checked before
 * anything is read, and the bytes are checked again after: a file someone committed by hand,
 * or one renamed to look like an image, is never served as one.
 */
export async function readAttachment(
  storage: Storage,
  id: string,
  name: string,
): Promise<{ bytes: Uint8Array; type: ImageType }> {
  if (!isTicketId(id) || !isAttachmentName(name)) {
    throw fail(
      'INVALID_PATH',
      `"${`${id}/${name}`.slice(0, 80)}" is not an attachment's ticket id and name.`,
      'An attachment is named like attachments/GEN-12/screen-shot.png, in lower case.',
    );
  }
  const path = assertSafePath(attachmentPath(id, name));
  const bytes = await storage.readBytes(path);
  const type = bytes === null ? undefined : sniffImage(bytes);
  if (bytes === null || type === undefined) {
    throw fail(
      'NOT_FOUND',
      bytes === null
        ? `There is no attachment ${path}.`
        : `${path} is not a PNG, JPEG, GIF or WebP image, so Clara does not show it.`,
      bytes === null
        ? 'Attach the image again: paste it into the ticket, or run `clara attach`.'
        : 'Replace the file with an image of one of those types, or remove it.',
      { path },
    );
  }
  return { bytes, type };
}
