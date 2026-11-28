/**
 * The rules every request to Clara's local server passes before it reaches the board (D15):
 * it must name this machine as its host, a write must come from Clara's own page as JSON of a
 * bounded size, and the board's data is only for a page holding the key `clara serve`
 * printed. They are plain functions of the request, so each is tested on its own.
 */
import type { ClaraError } from '../library/errors.js';
import { ATTACHMENT_LIMIT } from '../library/model/attachments.js';

/** The largest request body the server reads: a ticket's text is far smaller. */
export const BODY_LIMIT = 1024 * 1024;

/**
 * The largest body `attachment.add` may send: the biggest image an attachment may be, as
 * base64, and room for the rest of the JSON. At just over 4 MiB it stays under the 4.5 MB a
 * request to the hosted board's host may carry.
 */
export const UPLOAD_LIMIT = Math.ceil(ATTACHMENT_LIMIT / 3) * 4 + 64 * 1024;

/**
 * A request's body as text, or undefined when it is over `limit` bytes. A length the request
 * states over the limit is refused before anything is read; one under it is not believed,
 * and the bytes are counted as they arrive, since a host that mounts Clara may not hold a
 * request to the length it states. Reading stops at the first byte over.
 */
export async function readBody(request: Request, limit = BODY_LIMIT): Promise<string | undefined> {
  const stated = Number(request.headers.get('content-length') ?? 0);
  if (stated > limit) return undefined;
  if (request.body === null) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * The header that carries the key. A browser sends it only when the page's own script adds
 * it, and a page on another site cannot add it without a preflight, which is never granted.
 * Unlike a cookie, it is not sent to every server on 127.0.0.1 whatever its port.
 */
export const KEY_HEADER = 'x-clara-key';

/** The names a browser on this machine uses for it. Nothing else may be the Host. */
export const LOCAL_NAMES = ['127.0.0.1', 'localhost', '[::1]'] as const;

/**
 * Sent with every response. The page may run only its own scripts and styles, load nothing
 * from elsewhere, and never be framed; nothing it links to learns where the person came from.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  // An attachment is fetched with the key and shown from a blob: URL, which only the page's
  // own script can make.
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

/** Why the server turned a request away before it reached the board. */
export const REFUSALS = {
  HOST_NOT_LOCAL: {
    status: 403,
    message: 'This server only answers to this machine, and the request named another host.',
    hint: 'Open the board at the address `clara serve` printed, which starts with http://127.0.0.1.',
  },
  CROSS_SITE: {
    status: 403,
    message: "Only Clara's own page may change the board, and this request came from another.",
    hint: 'Make the change from the board itself, or with the clara command.',
  },
  NO_KEY: {
    status: 401,
    message: 'This page does not have the key to the board.',
    hint: 'Open the link `clara serve` printed in the terminal; it carries the key.',
  },
  WRONG_KEY: {
    status: 403,
    message: 'That is not the key `clara serve` printed for this board.',
    hint: 'Open the link from the terminal where `clara serve` runs. A key lasts until the server stops.',
  },
  NOT_JSON: {
    status: 415,
    message: 'The request must be JSON, sent as application/json.',
    hint: 'Set Content-Type: application/json and send a JSON object.',
  },
  BAD_JSON: {
    status: 400,
    message: 'The request body is not valid JSON.',
    hint: 'Send one JSON object, such as {}.',
  },
  TOO_LARGE: {
    status: 413,
    message: `The request is larger than ${BODY_LIMIT / 1024} KB.`,
    hint: 'Send less: long text belongs in a file in the repository, linked from the ticket.',
  },
  IMAGE_TOO_LARGE: {
    status: 413,
    message: `The image is larger than ${ATTACHMENT_LIMIT / 1024 / 1024} MB, the most an attachment can be.`,
    hint: 'Make it smaller, such as by cropping it or saving it as a JPEG, and attach it again.',
  },
  NO_OPERATION: {
    status: 404,
    message: 'There is no such operation over HTTP.',
    hint: 'The operations and their names are listed in docs/REST.md.',
  },
  WRONG_METHOD: {
    status: 405,
    message: 'Operations are called with POST.',
    hint: 'Send POST with a JSON object of the operation’s input.',
  },
} as const;

export type Refusal = keyof typeof REFUSALS;

/** Whether `host`, a Host header, names this machine on the port the server listens on. */
export function isLocalHost(host: string | undefined, port: number): boolean {
  if (host === undefined) return false;
  const lower = host.toLowerCase();
  const suffixes = port === 80 ? ['', ':80'] : [`:${port}`];
  return LOCAL_NAMES.some((name) => suffixes.some((suffix) => lower === `${name}${suffix}`));
}

/** Whether a method can change something, and so needs a same-site, JSON request. */
export function isWrite(method: string): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}

/**
 * Whether a request that writes came from a page of this server. The browser says so twice:
 * Origin names the page's own scheme, host and port, and Sec-Fetch-Site, when it is sent,
 * says the two are one. A request without an Origin is refused: every browser sends one with
 * a write, so only a program would leave it out, and a program can set it.
 */
export function isSameOrigin(headers: Headers, host: string): boolean {
  const origin = headers.get('origin');
  if (origin === null || origin.toLowerCase() !== `http://${host.toLowerCase()}`) return false;
  const site = headers.get('sec-fetch-site');
  return site === null || site === 'same-origin';
}

/** Whether a Content-Type header says JSON. */
export function isJson(contentType: string | null | undefined): boolean {
  if (contentType === null || contentType === undefined) return false;
  const [type = ''] = contentType.split(';');
  return type.trim().toLowerCase() === 'application/json';
}

/** The HTTP status that carries a refusal or failure from the board. */
export function statusOf(error: ClaraError): number {
  switch (error.code) {
    case 'NOT_FOUND':
    case 'NO_BOARD':
    case 'NO_RUN':
    case 'NO_ASK':
    case 'NO_PLAN':
    case 'NO_CHANGES':
      return 404;
    case 'NOT_SIGNED_IN':
      return 401;
    case 'RATE_LIMITED':
      return 429;
    case 'NO_ACCESS':
    case 'PERSON_ONLY':
    case 'AGENT_ONLY':
    case 'NOT_TRUSTED':
      return 403;
    case 'CONFLICT':
    case 'LOCKED':
    case 'ALREADY_EXISTS':
      return 409;
    default:
      if (error.kind === 'usage') return 400;
      if (error.kind === 'refused') return 409;
      return 500;
  }
}

/** Compares two secrets in time that does not depend on where they first differ. */
export function sameSecret(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i % Math.max(a.length, 1)] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
