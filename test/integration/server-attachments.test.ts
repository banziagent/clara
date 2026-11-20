/**
 * Attachments over HTTP: an image sent to `attachment.add` as base64 in JSON, with every check
 * a write has, and read back from `GET /api/attachments/<id>/<name>` with the type its bytes
 * are, `nosniff` and an inline name.
 */
import { describe, expect, it } from 'vitest';
import { ATTACHMENT_LIMIT } from '../../library/model/attachments.js';
import { UPLOAD_LIMIT } from '../../server/http.js';
import { testBoard } from '../helpers/board.js';
import { base64, GIF, HTML, PNG, SVG } from '../helpers/images.js';
import { testServer } from '../helpers/server.js';

async function served() {
  const board = testBoard();
  await board.create('Email links');
  return { board, server: testServer(board) };
}

describe('attaching over HTTP', () => {
  it('stores a pasted image and answers with the Markdown', async () => {
    const { board, server } = await served();
    const { status, body } = await server.op('attachment.add', {
      id: 'GEN-1',
      name: 'image.png',
      data: base64(PNG),
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      changed: true,
      value: {
        path: 'attachments/GEN-1/image.png',
        markdown: '![image](attachments/GEN-1/image.png)',
      },
    });
    expect(await board.storage.readBytes('attachments/GEN-1/image.png')).toEqual(PNG);
  });

  it('takes an image up to the limit, though that is more than any other body may be', async () => {
    const { server } = await served();
    const exact = new Uint8Array(ATTACHMENT_LIMIT);
    exact.set(PNG);
    const { status } = await server.op('attachment.add', {
      id: 'GEN-1',
      name: 'big.png',
      data: base64(exact),
    });
    expect(status).toBe(200);
    // Any other operation is held to a megabyte, whatever it is sent.
    const other = await server.op('ticket.comment', { id: 'GEN-1', text: 'x'.repeat(1024 * 1024) });
    expect(other.status).toBe(413);
    expect(other.body.error?.code).toBe('TOO_LARGE');
  });

  it('refuses a body over the upload limit before reading it, as IMAGE_TOO_LARGE', async () => {
    const { board, server } = await served();
    const response = await server.request('/api/ops/attachment.add', {
      method: 'POST',
      body: JSON.stringify({ id: 'GEN-1', name: 'huge.png', data: 'A'.repeat(UPLOAD_LIMIT) }),
    });
    expect(response.status).toBe(413);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('IMAGE_TOO_LARGE');
    expect(await board.storage.list('attachments')).toEqual([]);
  });

  it('refuses SVG and HTML whatever they are called', async () => {
    const { server } = await served();
    for (const [data, name] of [
      [SVG, 'logo.svg'],
      [SVG, 'logo.png'],
      [HTML, 'page.gif'],
    ] as const) {
      const { status, body } = await server.op('attachment.add', {
        id: 'GEN-1',
        name,
        data: base64(data),
      });
      expect(status, name).toBe(400);
      expect(body.error?.code).toBe('INVALID_INPUT');
    }
  });

  it('refuses an upload from another site, without the key, or not as JSON', async () => {
    const { board, server } = await served();
    const body = JSON.stringify({ id: 'GEN-1', name: 'a.png', data: base64(PNG) });
    const path = '/api/ops/attachment.add';
    const crossSite = await server.request(path, {
      method: 'POST',
      body,
      headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    });
    expect(crossSite.status).toBe(403);
    const noKey = await server.request(path, {
      method: 'POST',
      body,
      headers: { 'x-clara-key': null },
    });
    expect(noKey.status).toBe(401);
    const form = await server.request(path, {
      method: 'POST',
      body,
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
    });
    expect(form.status).toBe(415);
    expect(await board.storage.list('attachments')).toEqual([]);
  });
});

describe('reading an attachment over HTTP', () => {
  it('sends the bytes with the type they are, nosniff and an inline name', async () => {
    const { server } = await served();
    await server.op('attachment.add', { id: 'GEN-1', name: 'spinner.png', data: base64(GIF) });
    const response = await server.request('/api/attachments/GEN-1/spinner.gif');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/gif');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-disposition')).toBe('inline; filename="spinner.gif"');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('content-security-policy')).toContain("img-src 'self' data: blob:");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(GIF);
  });

  it('needs the key and a local host, as every read does', async () => {
    const { server } = await served();
    await server.op('attachment.add', { id: 'GEN-1', name: 'a.png', data: base64(PNG) });
    const noKey = await server.request('/api/attachments/GEN-1/a.png', {
      headers: { 'x-clara-key': null },
    });
    expect(noKey.status).toBe(401);
    const rebound = await server.request('/api/attachments/GEN-1/a.png', {
      headers: { host: 'evil.example' },
    });
    expect(rebound.status).toBe(403);
    const keyInQuery = await server.request(
      '/api/attachments/GEN-1/a.png?key=test-key-0123456789',
      {
        headers: { 'x-clara-key': null },
      },
    );
    expect(keyInQuery.status).toBe(401);
  });

  it('refuses a name that is not an attachment, and does not serve a file that is not an image', async () => {
    const { board, server } = await served();
    for (const path of [
      '/api/attachments/GEN-1/config.json',
      '/api/attachments/GEN-1/..%2Fconfig.json',
      '/api/attachments/GEN-1/a.svg',
      '/api/attachments/..%2F..%2Fconfig.json/a.png',
      '/api/attachments/gen-1/a.png',
    ]) {
      const response = await server.request(path);
      expect(response.status, path).toBe(400);
      expect(response.headers.get('content-type'), path).toContain('application/json');
    }
    await board.storage.commit(
      [{ type: 'write', path: 'attachments/GEN-1/fake.png', content: '<svg onload="x()"/>' }],
      'by hand',
    );
    const fake = await server.request('/api/attachments/GEN-1/fake.png');
    expect(fake.status).toBe(404);
    expect(fake.headers.get('content-type')).toContain('application/json');
    expect((await server.request('/api/attachments/GEN-1/gone.png')).status).toBe(404);
    expect(server.bugs).toEqual([]);
  });
});
