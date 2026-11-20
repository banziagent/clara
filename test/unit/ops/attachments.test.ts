/**
 * attachment.add and reading an attachment back, through the memory adapter and the disk one:
 * the limit, the types, names that try to climb out, de-duplication and the event.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixedEnv } from '../../../library/env.js';
import { isClaraError } from '../../../library/errors.js';
import { ATTACHMENT_LIMIT } from '../../../library/model/attachments.js';
import { activityUndo } from '../../../library/ops/activity.js';
import { attachmentAdd, readAttachment } from '../../../library/ops/attachments.js';
import { execute } from '../../../library/ops/engine.js';
import { projectInit } from '../../../library/ops/project.js';
import { ticketArchive, ticketCreate } from '../../../library/ops/tickets.js';
import { diskStorage } from '../../../library/storage/fs.js';
import type { Storage } from '../../../library/storage/types.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';
import { base64, GIF, HTML, JPEG, PNG, SVG, WEBP } from '../../helpers/images.js';
import { tempDir } from '../../helpers/tmp.js';

async function refusal(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (isClaraError(error)) return error;
    throw error;
  }
  throw new Error('Expected a refusal.');
}

describe('attachment.add', () => {
  it('stores the image under the ticket, logs it and returns the Markdown', async () => {
    const board = testBoard();
    const id = await board.create('Email links');
    const { value, changed } = await board.run(attachmentAdd, PERSON, {
      id: '1',
      name: 'Screen Shot.png',
      data: base64(PNG),
    });
    expect(changed).toBe(true);
    expect(value).toEqual({
      ticket: id,
      name: 'screen-shot.png',
      path: 'attachments/GEN-1/screen-shot.png',
      type: 'image/png',
      size: PNG.length,
      markdown: '![screen-shot](attachments/GEN-1/screen-shot.png)',
    });
    expect(await board.storage.readBytes(value.path)).toEqual(PNG);
    const attached = (await board.events()).at(-1);
    expect(attached).toMatchObject({
      actor: PERSON,
      kind: 'attached',
      ticket: id,
      data: { name: 'screen-shot.png', path: value.path, type: 'image/png', size: PNG.length },
    });
    expect(await readAttachment(board.storage, id, 'screen-shot.png')).toEqual({
      bytes: PNG,
      type: 'image/png',
    });
  });

  it('keeps each type it takes, with the extension of the bytes, and agents may attach', async () => {
    const board = testBoard();
    await board.create('Email links');
    const names: string[] = [];
    for (const [data, name] of [
      [JPEG, 'photo.jpeg'],
      [GIF, 'spinner.png'],
      [WEBP, 'shot.webp'],
    ] as const) {
      const { value } = await board.run(attachmentAdd, AGENT, {
        id: 'GEN-1',
        name,
        data: base64(data),
      });
      names.push(value.name);
    }
    expect(names).toEqual(['photo.jpg', 'spinner.gif', 'shot.webp']);
  });

  it('refuses SVG and anything else that is not one of the four images', async () => {
    const board = testBoard();
    await board.create('Email links');
    for (const [data, name] of [
      [SVG, 'logo.svg'],
      [SVG, 'logo.png'],
      [HTML, 'page.png'],
      [new TextEncoder().encode('just text'), 'notes.gif'],
    ] as const) {
      const error = await board.refuse(attachmentAdd, PERSON, {
        id: '1',
        name,
        data: base64(data),
      });
      expect(error.code).toBe('INVALID_INPUT');
      expect(error.message).toContain('is not a PNG, JPEG, GIF or WebP image');
    }
    expect(await board.storage.list('attachments')).toEqual([]);
  });

  it('refuses an image over the limit, and text that is not base64', async () => {
    const board = testBoard();
    await board.create('Email links');
    const big = new Uint8Array(ATTACHMENT_LIMIT + 1);
    big.set(PNG);
    const over = await board.refuse(attachmentAdd, PERSON, {
      id: '1',
      name: 'big.png',
      data: base64(big),
    });
    expect(over.code).toBe('INVALID_INPUT');
    const exact = new Uint8Array(ATTACHMENT_LIMIT);
    exact.set(PNG);
    const { value } = await board.run(attachmentAdd, PERSON, {
      id: '1',
      name: 'exact.png',
      data: base64(exact),
    });
    expect(value.size).toBe(ATTACHMENT_LIMIT);
    for (const data of ['not base64!', 'iVBORw0KGgo', '']) {
      const error = await board.refuse(attachmentAdd, PERSON, { id: '1', name: 'a.png', data });
      expect(error.code).toBe('INVALID_INPUT');
    }
  });

  it('makes a name that tries to climb out into a plain one inside the folder', async () => {
    const board = testBoard();
    await board.create('Email links');
    for (const name of ['../../config.json', '..\\..\\tickets\\GEN-1.md', '/etc/passwd', '..']) {
      await board.run(attachmentAdd, PERSON, { id: '1', name, data: base64(PNG) });
    }
    const paths = (await board.storage.list('')).map((entry) => entry.path);
    expect(paths.filter((path) => path.startsWith('attachments/'))).toEqual([
      'attachments/GEN-1/config.png',
      'attachments/GEN-1/gen-1.png',
      'attachments/GEN-1/image.png',
      'attachments/GEN-1/passwd.png',
    ]);
    expect(
      paths.filter(
        (path) => !/^(?:attachments\/GEN-1\/|tickets\/|activity\/|config\.json$)/.test(path),
      ),
    ).toEqual([]);
  });

  it('refuses an id that is not a live ticket, or that tries to climb out', async () => {
    const board = testBoard();
    await board.create('Email links');
    await board.create('Old');
    await board.run(ticketArchive, PERSON, { id: '2' });
    const data = base64(PNG);
    expect((await board.refuse(attachmentAdd, PERSON, { id: '9', name: 'a.png', data })).code).toBe(
      'NOT_FOUND',
    );
    const archived = await board.refuse(attachmentAdd, PERSON, { id: '2', name: 'a.png', data });
    expect(archived.code).toBe('NOT_FOUND');
    expect(archived.message).toContain('archived');
    for (const id of ['../GEN-1', 'GEN-1/..', '..', 'GEN-1/../../x']) {
      const error = await board.refuse(attachmentAdd, PERSON, { id, name: 'a.png', data });
      expect(['INVALID_INPUT', 'INVALID_ID']).toContain(error.code);
    }
    expect(await board.storage.list('attachments')).toEqual([]);
  });

  it('gives a second image of the same name -2, and never overwrites the first', async () => {
    const board = testBoard();
    await board.create('Email links');
    const first = await board.run(attachmentAdd, PERSON, {
      id: '1',
      name: 'shot.png',
      data: base64(PNG),
    });
    const second = await board.run(attachmentAdd, PERSON, {
      id: '1',
      name: 'Shot.PNG',
      data: base64(PNG),
    });
    const third = await board.run(attachmentAdd, PERSON, {
      id: '1',
      name: 'shot.png',
      data: base64(PNG),
    });
    expect([first.value.name, second.value.name, third.value.name]).toEqual([
      'shot.png',
      'shot-2.png',
      'shot-3.png',
    ]);
  });

  it('cannot be undone, since undo puts back text and the file may already be shown', async () => {
    const board = testBoard();
    await board.create('Email links');
    await board.run(attachmentAdd, PERSON, { id: '1', name: 'shot.png', data: base64(PNG) });
    // Nothing of the attachment is kept to undo, so undo reaches back to the ticket's creation,
    // and refuses it because the attachment's event has rewritten the ticket since.
    const error = await board.refuse(activityUndo, PERSON, {});
    expect(error.message).toContain('ticket.create');
    expect(await board.storage.readBytes('attachments/GEN-1/shot.png')).toEqual(PNG);
  });
});

describe('readAttachment', () => {
  it('refuses a name or id that is not an attachment, before reading anything', async () => {
    const board = testBoard();
    await board.create('Email links');
    for (const [id, name] of [
      ['GEN-1', '../config.json'],
      ['GEN-1', 'config.json'],
      ['GEN-1', 'shot.svg'],
      ['..', 'shot.png'],
      ['gen-1', 'shot.png'],
      ['GEN-1/..', 'shot.png'],
    ] as const) {
      expect((await refusal(readAttachment(board.storage, id, name))).code).toBe('INVALID_PATH');
    }
  });

  it('does not serve a missing file, or one that is not an image', async () => {
    const board = testBoard();
    await board.create('Email links');
    await board.storage.commit(
      [{ type: 'write', path: 'attachments/GEN-1/fake.png', content: '<svg onload="x()"/>' }],
      'by hand',
    );
    const fake = await refusal(readAttachment(board.storage, 'GEN-1', 'fake.png'));
    expect(fake.code).toBe('NOT_FOUND');
    expect(fake.message).toContain('not a PNG');
    const missing = await refusal(readAttachment(board.storage, 'GEN-1', 'gone.png'));
    expect(missing.code).toBe('NOT_FOUND');
  });
});

describe('attachments on disk', () => {
  it('writes the bytes as they are, and reads them back', async () => {
    const dir = join(tempDir('clara-attach-'), '.clara');
    const storage: Storage = diskStorage(dir);
    const session = { storage, env: fixedEnv() };
    await execute(projectInit, session, PERSON, { key: 'GEN', name: 'Attach' });
    await execute(ticketCreate, session, PERSON, { title: 'Email links' });
    const { value } = await execute(attachmentAdd, session, PERSON, {
      id: '1',
      name: '../../Screen Shot.png',
      data: base64(PNG),
    });
    expect(value.path).toBe('attachments/GEN-1/screen-shot.png');
    expect(Uint8Array.from(readFileSync(join(dir, value.path)))).toEqual(PNG);
    expect(readdirSync(join(dir, 'attachments', 'GEN-1'))).toEqual(['screen-shot.png']);
    expect(existsSync(join(dir, '..', 'Screen Shot.png'))).toBe(false);
    const again = await execute(attachmentAdd, session, PERSON, {
      id: '1',
      name: 'screen-shot.png',
      data: base64(JPEG),
    });
    expect(again.value.name).toBe('screen-shot.jpg');
    const third = await execute(attachmentAdd, session, PERSON, {
      id: '1',
      name: 'screen shot.png',
      data: base64(GIF),
    });
    expect(third.value.name).toBe('screen-shot.gif');
    const fourth = await execute(attachmentAdd, session, PERSON, {
      id: '1',
      name: 'Screen-Shot.png',
      data: base64(PNG),
    });
    expect(fourth.value.name).toBe('screen-shot-2.png');
    expect(await readAttachment(storage, 'GEN-1', 'screen-shot-2.png')).toEqual({
      bytes: PNG,
      type: 'image/png',
    });
  });
});
