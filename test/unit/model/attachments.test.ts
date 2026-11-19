/** Attachments' names, types and references: what the operation, servers and page all check. */
import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_LIMIT,
  attachmentMarkdown,
  attachmentName,
  attachmentPath,
  attachmentRef,
  isAttachmentName,
  sniffImage,
} from '../../../library/model/attachments.js';
import { GIF, HTML, JPEG, PNG, SVG, WEBP } from '../../helpers/images.js';

describe('sniffImage', () => {
  it('tells the four kept types by their first bytes', () => {
    expect(sniffImage(PNG)).toBe('image/png');
    expect(sniffImage(JPEG)).toBe('image/jpeg');
    expect(sniffImage(GIF)).toBe('image/gif');
    expect(sniffImage(WEBP)).toBe('image/webp');
    expect(sniffImage(Uint8Array.from([...'GIF87a'].map((c) => c.charCodeAt(0))))).toBe(
      'image/gif',
    );
  });

  it('refuses SVG, HTML, a cut-off header and nothing at all', () => {
    expect(sniffImage(SVG)).toBeUndefined();
    expect(sniffImage(HTML)).toBeUndefined();
    expect(sniffImage(PNG.subarray(0, 7))).toBeUndefined();
    expect(sniffImage(new Uint8Array())).toBeUndefined();
    // RIFF is also WAV and AVI: only a RIFF that says WEBP is an image.
    const wav = Uint8Array.from([...'RIFF\0\0\0\0WAVEfmt '].map((c) => c.charCodeAt(0)));
    expect(sniffImage(wav)).toBeUndefined();
  });

  it('keeps images of up to 3 MiB', () => {
    expect(ATTACHMENT_LIMIT).toBe(3 * 1024 * 1024);
  });
});

describe('attachmentName', () => {
  it('is a slug of the name with the extension of the type the bytes are', () => {
    expect(attachmentName('Screen Shot 2026-11-24 at 10.15.png', 'image/png')).toBe(
      'screen-shot-2026-11-24-at-10-15.png',
    );
    expect(attachmentName('photo.JPEG', 'image/jpeg')).toBe('photo.jpg');
    // The type comes from the bytes, so a lying extension does not survive.
    expect(attachmentName('evil.svg', 'image/png')).toBe('evil.png');
    expect(attachmentName('page.html', 'image/gif')).toBe('page.gif');
    expect(attachmentName('Café déjà vu.webp', 'image/webp')).toBe('cafe-deja-vu.webp');
  });

  it('keeps only the last part of a path, so nothing climbs out', () => {
    expect(attachmentName('../../.ssh/id_rsa.png', 'image/png')).toBe('id-rsa.png');
    expect(attachmentName('..\\..\\Windows\\win.ini', 'image/png')).toBe('win.png');
    expect(attachmentName('/etc/passwd', 'image/png')).toBe('passwd.png');
    expect(attachmentName('..', 'image/png')).toBe('image.png');
    expect(attachmentName('.png', 'image/png')).toBe('image.png');
    expect(attachmentName('', 'image/png')).toBe('image.png');
    expect(attachmentName('图片.png', 'image/png')).toBe('image.png');
  });

  it('never spells a name Windows keeps for a device', () => {
    expect(attachmentName('CON.png', 'image/png')).toBe('image-con.png');
    expect(attachmentName('nul', 'image/gif')).toBe('image-nul.gif');
    expect(attachmentName('com1.jpg', 'image/jpeg')).toBe('image-com1.jpg');
    expect(attachmentName('console.png', 'image/png')).toBe('console.png');
  });

  it('cuts a long name, and the result is always a valid attachment name', () => {
    const name = attachmentName(`${'a'.repeat(300)}.png`, 'image/png');
    expect(name).toBe(`${'a'.repeat(60)}.png`);
    for (const original of ['x', 'A b', '---', 'a--b', 'Ω', 'x'.repeat(61), 'aux.png', 'lpt9']) {
      expect(isAttachmentName(attachmentName(original, 'image/webp'))).toBe(true);
    }
  });

  it('gives a name already taken -2, -3 and so on, in any case', () => {
    expect(attachmentName('shot.png', 'image/png', ['shot.png'])).toBe('shot-2.png');
    expect(attachmentName('shot.png', 'image/png', ['SHOT.PNG', 'shot-2.png'])).toBe('shot-3.png');
    // Another type is another file.
    expect(attachmentName('shot.png', 'image/gif', ['shot.png'])).toBe('shot.gif');
  });
});

describe('isAttachmentName and attachmentRef', () => {
  it('takes only stored names', () => {
    for (const good of ['shot.png', 'a.jpg', 'screen-shot-2.webp', 'image-con.gif', '1.png']) {
      expect(isAttachmentName(good)).toBe(true);
    }
    for (const bad of [
      'Shot.png',
      'shot.svg',
      'shot.png.html',
      '.png',
      '-a.png',
      'a-.png',
      '../a.png',
      'a/b.png',
      'a\\b.png',
      'con.png',
      'shot.PNG',
      'shot.jpeg',
      'shot',
      '%2e%2e.png',
      'a b.png',
    ]) {
      expect(isAttachmentName(bad), bad).toBe(false);
    }
  });

  it('reads a reference to an attachment, and nothing else', () => {
    expect(attachmentRef('attachments/GEN-12/shot.png')).toEqual({
      id: 'GEN-12',
      name: 'shot.png',
    });
    for (const bad of [
      'attachments/GEN-12/../config.json',
      'attachments/../GEN-12/shot.png',
      'attachments/gen-12/shot.png',
      'attachments/GEN-0/shot.png',
      'attachments/GEN-12/shot.svg',
      'attachments/GEN-12/sub/shot.png',
      '/attachments/GEN-12/shot.png',
      './attachments/GEN-12/shot.png',
      'https://example.com/attachments/GEN-12/shot.png',
      'attachments/GEN-12/con.png',
      'attachments/GEN-12/shot.png?x=1',
    ]) {
      expect(attachmentRef(bad), bad).toBeUndefined();
    }
  });

  it('makes the path and the Markdown that shows it', () => {
    const path = attachmentPath('GEN-12', 'screen-shot.png');
    expect(path).toBe('attachments/GEN-12/screen-shot.png');
    expect(attachmentMarkdown(path)).toBe('![screen-shot](attachments/GEN-12/screen-shot.png)');
    expect(attachmentRef(path)).toEqual({ id: 'GEN-12', name: 'screen-shot.png' });
  });
});
