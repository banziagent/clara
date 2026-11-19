/**
 * Small images for the attachment tests: a real one-pixel PNG a browser can draw, the first
 * bytes of each other type Clara keeps, and files that only pretend to be images.
 */

/** A one-pixel PNG, whole, so a browser draws it. */
export const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export const PNG = Uint8Array.from(Buffer.from(PNG_BASE64, 'base64'));

const bytes = (...parts: (string | number[])[]) =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === 'string' ? [...part].map((char) => char.charCodeAt(0)) : part,
    ),
  );

export const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 'JFIF', [0, 1, 1]);
export const GIF = bytes('GIF89a', [1, 0, 1, 0, 0, 0, 0]);
export const WEBP = bytes('RIFF', [26, 0, 0, 0], 'WEBPVP8L', [13, 0, 0, 0]);

/** SVG, which can carry script, named and typed as if it were a PNG. */
export const SVG = bytes(
  '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>',
);

/** HTML that hopes to be sniffed as a page. */
export const HTML = bytes('<!doctype html><script>alert(1)</script>');

export const base64 = (data: Uint8Array) => Buffer.from(data).toString('base64');
