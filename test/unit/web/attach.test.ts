/** What pasting an image into ticket text does with the bytes and the text around the cursor. */
import { describe, expect, it } from 'vitest';
import { placeText, toBase64 } from '../../../web/lib/attach.js';
import { PNG, PNG_BASE64 } from '../../helpers/images.js';

describe('toBase64', () => {
  it('encodes the bytes as Node does, a large image included', () => {
    expect(toBase64(PNG)).toBe(PNG_BASE64);
    const big = new Uint8Array(200_000).map((_, at) => (at * 7) % 256);
    expect(toBase64(big)).toBe(Buffer.from(big).toString('base64'));
    expect(toBase64(new Uint8Array())).toBe('');
  });
});

describe('placeText', () => {
  const md = '![shot](attachments/GEN-1/shot.png)';

  it('puts the Markdown where the cursor was, in place of the selection', () => {
    expect(placeText('ab', { value: 'ab', start: 1, end: 1 }, md)).toEqual({
      text: `a${md}b`,
      caret: 1 + md.length,
    });
    expect(placeText('a sel b', { value: 'a sel b', start: 2, end: 5 }, md)).toEqual({
      text: `a ${md} b`,
      caret: 2 + md.length,
    });
  });

  it('puts it at the end, on a line of its own, when the text changed while it was sent', () => {
    expect(placeText('ab typed', { value: 'ab', start: 1, end: 1 }, md)).toEqual({
      text: `ab typed\n${md}`,
      caret: `ab typed\n${md}`.length,
    });
    expect(placeText('', { value: 'x', start: 0, end: 0 }, md).text).toBe(md);
  });
});
