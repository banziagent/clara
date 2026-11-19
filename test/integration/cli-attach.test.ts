/** `clara attach`: an image file into a ticket's attachments, and the Markdown printed. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ATTACHMENT_LIMIT } from '../../library/model/attachments.js';
import { cliSession } from '../helpers/cli.js';
import { JPEG, PNG, SVG } from '../helpers/images.js';

async function board() {
  const s = cliSession();
  await s.ok(['init', '--yes', '--key', 'WEB']);
  await s.ok(['add', 'Send sign-in links']);
  return s;
}

describe('clara attach', () => {
  it('saves the image under the ticket and prints the Markdown that shows it', async () => {
    const s = await board();
    writeFileSync(join(s.dir, 'Screen Shot.png'), PNG);
    const result = await s.clara(['attach', '1', 'Screen Shot.png']);
    expect(result.code).toBe(0);
    expect(result.out).toBe('![screen-shot](attachments/WEB-1/screen-shot.png)\n');
    expect(result.err).toContain('Saved .clara/attachments/WEB-1/screen-shot.png');
    expect(
      Uint8Array.from(
        readFileSync(join(s.dir, '.clara', 'attachments', 'WEB-1', 'screen-shot.png')),
      ),
    ).toEqual(PNG);

    // The same name again is kept beside the first; --quiet prints only the Markdown.
    const again = await s.clara(['attach', 'web-1', 'Screen Shot.png', '--quiet']);
    expect(again).toMatchObject({
      code: 0,
      out: '![screen-shot-2](attachments/WEB-1/screen-shot-2.png)\n',
      err: '',
    });

    // The log says what happened.
    expect(await s.ok(['log', '1'])).toContain('attached screen-shot.png');
  });

  it('answers --json with the whole answer, the type read from the bytes', async () => {
    const s = await board();
    writeFileSync(join(s.dir, 'photo.png'), JPEG);
    const answer = JSON.parse(await s.ok(['attach', '1', 'photo.png', '--json']));
    expect(answer).toEqual({
      ticket: 'WEB-1',
      name: 'photo.jpg',
      path: 'attachments/WEB-1/photo.jpg',
      type: 'image/jpeg',
      size: JPEG.length,
      markdown: '![photo](attachments/WEB-1/photo.jpg)',
    });
  });

  it('refuses SVG, a file too large, a folder, a missing file and a missing ticket', async () => {
    const s = await board();
    writeFileSync(join(s.dir, 'logo.svg'), SVG);
    const svg = await s.clara(['attach', '1', 'logo.svg']);
    expect(svg.code).not.toBe(0);
    expect(svg.err).toContain('is not a PNG, JPEG, GIF or WebP image');
    expect(svg.err).toContain('SVG');

    const big = Buffer.alloc(ATTACHMENT_LIMIT + 1);
    big.set(PNG);
    writeFileSync(join(s.dir, 'big.png'), big);
    const tooBig = await s.clara(['attach', '1', 'big.png']);
    expect(tooBig.code).not.toBe(0);
    expect(tooBig.err).toContain('an attachment can be at most 3 MB');

    const folder = await s.clara(['attach', '1', '.clara']);
    expect(folder.err).toContain('is not a file');
    const missing = await s.clara(['attach', '1', 'nowhere.png']);
    expect(missing.err).toContain('Could not read nowhere.png');

    writeFileSync(join(s.dir, 'a.png'), PNG);
    const noTicket = await s.clara(['attach', '9', 'a.png']);
    expect(noTicket.err).toContain('There is no ticket WEB-9');
    const climbing = await s.clara(['attach', '../1', 'a.png']);
    expect(climbing.code).not.toBe(0);

    expect(await s.ok(['log'])).not.toContain('attached');
  });
});
