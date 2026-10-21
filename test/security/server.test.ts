/**
 * D15, the local server. It binds to this machine only, answers only to this machine's names,
 * takes writes only from its own page as bounded JSON, gives the board only to a page that
 * sends its key, and sends a strict content security policy with every response.
 */
import { createConnection } from 'node:net';
import { networkInterfaces } from 'node:os';
import { describe, expect, it } from 'vitest';
import type { Assets } from '../../server/assets.js';
import { BODY_LIMIT, CONTENT_SECURITY_POLICY, KEY_HEADER, ONCE_TTL_MS } from '../../server/http.js';
import { startServer } from '../../server/index.js';
import { PERSON, testBoard } from '../helpers/board.js';
import { KEY, PORT, testServer } from '../helpers/server.js';

const encoder = new TextEncoder();
const ASSETS: Assets = new Map([
  [
    '/index.html',
    { body: encoder.encode('<!doctype html>'), type: 'text/html', etag: '"i"', immutable: false },
  ],
  [
    '/assets/app-1.js',
    { body: encoder.encode('1'), type: 'text/javascript', etag: '"a"', immutable: true },
  ],
]);

const create = (title: string) => ({
  method: 'POST',
  body: JSON.stringify({ title }),
});

async function ticketCount(board: ReturnType<typeof testBoard>): Promise<number> {
  return (await board.board()).tickets.size;
}

describe('the local server’s host check', () => {
  it('refuses a Host that is not this machine, on every route: DNS rebinding finds nothing', async () => {
    const board = testBoard();
    const server = testServer(board, { assets: ASSETS });
    for (const host of [
      'evil.example:4545',
      'localhost.evil.example:4545',
      `127.0.0.1:${PORT + 1}`,
    ]) {
      for (const [path, init] of [
        ['/', {}],
        ['/assets/app-1.js', {}],
        ['/api/session', {}],
        ['/api/ops/board.get', { method: 'POST', body: '{}' }],
        ['/api/ops/ticket.create', create('Rebound')],
        ['/api/key', { method: 'POST', body: JSON.stringify({ once: server.once.mint() }) }],
      ] as const) {
        const response = await server.request(path, { ...init, headers: { host } });
        expect(response.status, `${host} ${path}`).toBe(403);
        expect(response.headers.get('set-cookie')).toBeNull();
      }
    }
    expect(await ticketCount(board)).toBe(0);
  });
});

describe('the local server’s write checks', () => {
  it('refuses a write from another site, or one that hides where it came from', async () => {
    const board = testBoard();
    const server = testServer(board);
    for (const headers of [
      { origin: null, 'sec-fetch-site': null },
      { origin: 'http://evil.example' },
      { origin: 'null' },
      { origin: `http://localhost:${PORT}` },
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
    ] as Record<string, string | null>[]) {
      const response = await server.request('/api/ops/ticket.create', {
        ...create('Forged'),
        headers,
      });
      expect(response.status, JSON.stringify(headers)).toBe(403);
      expect((await response.json()).error.code).toBe('CROSS_SITE');
    }
    expect(await ticketCount(board)).toBe(0);
  });

  it('refuses a write that is not JSON: the kinds a form can send without asking', async () => {
    const board = testBoard();
    const server = testServer(board);
    for (const type of [
      null,
      'text/plain',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
    ]) {
      const response = await server.request('/api/ops/ticket.create', {
        ...create('Formed'),
        headers: { 'content-type': type },
      });
      expect(response.status, String(type)).toBe(415);
      expect((await response.json()).error.code).toBe('NOT_JSON');
    }
    expect(await ticketCount(board)).toBe(0);
  });

  it(`refuses a body over ${BODY_LIMIT / 1024} KB, whatever it says its length is`, async () => {
    const board = testBoard();
    const server = testServer(board);
    const big = JSON.stringify({ title: 'Big', description: 'x'.repeat(BODY_LIMIT) });
    const told = await server.request('/api/ops/ticket.create', { method: 'POST', body: big });
    expect(told.status).toBe(413);
    expect((await told.json()).error.code).toBe('TOO_LARGE');
    const hidden = await server.request('/api/ops/ticket.create', {
      method: 'POST',
      body: big,
      headers: { 'content-length': '20' },
    });
    expect(hidden.status).not.toBe(200);
    expect(await ticketCount(board)).toBe(0);
  });

  it('never answers a preflight with leave to call it from another site', async () => {
    const board = testBoard();
    const server = testServer(board);
    const response = await server.request('/api/ops/ticket.create', {
      method: 'OPTIONS',
      headers: {
        origin: 'http://evil.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': `content-type, ${KEY_HEADER}`,
        [KEY_HEADER]: null,
      },
    });
    expect(response.ok).toBe(false);
    for (const [name] of response.headers) expect(name).not.toMatch(/^access-control-/);
  });

  it('refuses a body that is not JSON after all', async () => {
    const server = testServer(testBoard());
    const response = await server.request('/api/ops/board.get', { method: 'POST', body: '{' });
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('BAD_JSON');
  });
});

describe('the local server’s key', () => {
  it('gives the board only to a page that sends the key, in its own header', async () => {
    const board = testBoard();
    await board.create('Private plans');
    const server = testServer(board);
    const none = await server.request('/api/ops/board.get', {
      method: 'POST',
      body: '{}',
      headers: { [KEY_HEADER]: null },
    });
    expect(none.status).toBe(401);
    expect((await none.json()).error.code).toBe('NO_KEY');
    for (const [path, headers, status] of [
      ['/api/session', { [KEY_HEADER]: 'guess' }, 403],
      ['/api/session', { [KEY_HEADER]: `${KEY}0` }, 403],
      ['/api/session', { [KEY_HEADER]: KEY.toUpperCase() }, 403],
      // The key anywhere but its header is no key: a cookie goes to every port on 127.0.0.1,
      // and a URL is written to histories and logs.
      ['/api/session', { [KEY_HEADER]: null, cookie: `clara-key-${PORT}=${KEY}` }, 401],
      [`/api/session?key=${KEY}`, { [KEY_HEADER]: null }, 401],
      ['/api/session', { [KEY_HEADER]: null, authorization: `Bearer ${KEY}` }, 401],
    ] as const) {
      const response = await server.request(path, { headers });
      expect(response.status, `${path} ${JSON.stringify(headers)}`).toBe(status);
      expect(await response.text()).not.toContain('Private plans');
    }
    const events = await server.request('/api/events', { headers: { [KEY_HEADER]: null } });
    expect(events.status).toBe(401);
  });

  it('trades a single-use token for the key once, and never a second time', async () => {
    const server = testServer(testBoard());
    const once = server.once.mint();
    const trade = (body: string, headers: Record<string, string | null> = {}) =>
      server.request('/api/key', {
        method: 'POST',
        body,
        headers: { [KEY_HEADER]: null, ...headers },
      });
    const traded = await trade(JSON.stringify({ once }));
    expect(traded.status).toBe(200);
    expect(traded.headers.get('cache-control')).toBe('no-store');
    expect((await traded.json()).value).toEqual({ key: KEY });
    const again = await trade(JSON.stringify({ once }));
    expect(again.status).toBe(403);
    expect((await again.json()).error.code).toBe('LINK_USED');
    for (const body of [
      '{}',
      '{"once":""}',
      '{"once":"once-1"}',
      `{"once":"${KEY}"}`,
      '{"once":7}',
    ]) {
      const response = await trade(body);
      expect(response.status, body).toBe(403);
      expect(await response.text()).not.toContain(KEY);
    }
  });

  it('lets a token go stale after a minute, and only its own page trade it', async () => {
    const server = testServer(testBoard());
    const stale = server.once.mint();
    server.wait(ONCE_TTL_MS);
    const late = await server.request('/api/key', {
      method: 'POST',
      body: JSON.stringify({ once: stale }),
    });
    expect((await late.json()).error.code).toBe('LINK_USED');
    const once = server.once.mint();
    for (const [headers, code] of [
      [{ origin: 'http://evil.example' }, 'CROSS_SITE'],
      [{ origin: null }, 'CROSS_SITE'],
      [{ 'content-type': 'text/plain' }, 'NOT_JSON'],
      [{ host: 'evil.example' }, 'HOST_NOT_LOCAL'],
    ] as const) {
      const response = await server.request('/api/key', {
        method: 'POST',
        body: JSON.stringify({ once }),
        headers,
      });
      expect((await response.json()).error.code, JSON.stringify(headers)).toBe(code);
    }
    // Each refusal came before the token was looked at, so the page itself can still use it.
    const own = await server.request('/api/key', {
      method: 'POST',
      body: JSON.stringify({ once }),
    });
    expect(own.status).toBe(200);
  });

  it('serves the page itself without the key, since it holds no data', async () => {
    const server = testServer(testBoard(), { assets: ASSETS });
    const page = await server.request('/', { headers: { [KEY_HEADER]: null } });
    expect(page.status).toBe(200);
  });
});

describe('the local server’s headers', () => {
  it('sends the content security policy and the rest with every kind of response', async () => {
    const board = testBoard();
    const server = testServer(board, { assets: ASSETS });
    const responses = [
      await server.request('/'),
      await server.request('/assets/app-1.js'),
      await server.request('/nothing-here'),
      await server.request('/api/session'),
      await server.request('/api/ops/board.get', { method: 'POST', body: '{}' }),
      await server.request('/api/ops/ticket.get', { method: 'POST', body: '{"id":"GEN-404"}' }),
      await server.request('/api/ops/board.get', { method: 'POST', body: '{', headers: {} }),
      await server.request('/', { headers: { host: 'evil.example' } }),
      await server.request('/api/key', { method: 'POST', body: '{"once":"x"}' }),
      await server.request('/api/events'),
    ];
    for (const response of responses) {
      const where = `${response.status} ${response.url}`;
      expect(response.headers.get('content-security-policy'), where).toBe(CONTENT_SECURITY_POLICY);
      expect(response.headers.get('x-content-type-options'), where).toBe('nosniff');
      expect(response.headers.get('referrer-policy'), where).toBe('no-referrer');
      expect(response.headers.get('x-frame-options'), where).toBe('DENY');
    }
    await responses.at(-1)?.body?.cancel();
    server.live.close();
  });

  it('never lets the board’s answers be cached', async () => {
    const server = testServer(testBoard());
    const response = await server.request('/api/ops/board.get', { method: 'POST', body: '{}' });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('the local server’s files', () => {
  it('serves only the files of the build, whatever a path spells', async () => {
    const server = testServer(testBoard(), { assets: ASSETS });
    for (const path of [
      '/../package.json',
      '/%2e%2e/package.json',
      '/assets/../../package.json',
      '/assets/%2e%2e%2fpackage.json',
      '//etc/passwd',
      '/.vite/manifest.json',
      '/assets\\..\\package.json',
    ]) {
      const response = await server.request(path);
      expect(response.status, path).toBe(404);
    }
  });
});

describe('the local server on a socket', () => {
  it('listens on 127.0.0.1 alone, not on the machine’s other addresses', async () => {
    const board = testBoard();
    const running = await startServer({ session: board.session, actor: PERSON, port: 0 });
    try {
      expect(running.url).toBe(`http://127.0.0.1:${running.port}/`);
      const own = await fetch(`${running.url}api/session`);
      expect(own.status).toBe(401);
      const outward = Object.values(networkInterfaces())
        .flat()
        .find((address) => address !== undefined && !address.internal && address.family === 'IPv4');
      if (outward !== undefined) {
        // The machine's own address on its network: the packets never leave the machine.
        const refused = await new Promise<string>((resolve) => {
          const socket = createConnection({ host: outward.address, port: running.port });
          socket.setTimeout(2000, () => {
            socket.destroy();
            resolve('timed out');
          });
          socket.once('connect', () => {
            socket.destroy();
            resolve('connected');
          });
          socket.once('error', (error: NodeJS.ErrnoException) => resolve(String(error.code)));
        });
        expect(refused).not.toBe('connected');
      }
    } finally {
      await running.close();
    }
  });

  it('refuses a body sent in chunks once it passes the limit', async () => {
    const board = testBoard();
    const running = await startServer({ session: board.session, actor: PERSON, port: 0, key: KEY });
    try {
      const chunk = encoder.encode('x'.repeat(64 * 1024));
      let sent = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent > BODY_LIMIT * 2) controller.close();
          else {
            sent += chunk.length;
            controller.enqueue(chunk);
          }
        },
      });
      const host = `127.0.0.1:${running.port}`;
      const response = await fetch(`${running.url}api/ops/ticket.create`, {
        method: 'POST',
        body,
        duplex: 'half',
        headers: {
          origin: `http://${host}`,
          'content-type': 'application/json',
          [KEY_HEADER]: KEY,
        },
      } as RequestInit);
      expect(response.status).toBe(413);
      expect(await ticketCount(board)).toBe(0);
    } finally {
      await running.close();
    }
  });

  it('keeps the key after the link’s #, which a browser never sends, and acts on the board with it', async () => {
    const board = testBoard();
    const running = await startServer({ session: board.session, actor: PERSON, port: 0 });
    try {
      const link = new URL(running.link);
      expect(`${link.origin}${link.pathname}`).toBe(running.url);
      expect(link.search).toBe('');
      const key = new URLSearchParams(link.hash.slice(1)).get('key') ?? '';
      expect(key).toMatch(/^[\w-]{43}$/);
      const host = `127.0.0.1:${running.port}`;
      const response = await fetch(`${running.url}api/ops/ticket.create`, {
        method: 'POST',
        body: JSON.stringify({ title: 'From the page' }),
        headers: {
          origin: `http://${host}`,
          'content-type': 'application/json',
          [KEY_HEADER]: key,
        },
      });
      expect(response.status).toBe(200);
      expect(await ticketCount(board)).toBe(1);
    } finally {
      await running.close();
    }
  });

  it('hands another program a link without the key, good once', async () => {
    const board = testBoard();
    const running = await startServer({ session: board.session, actor: PERSON, port: 0, key: KEY });
    try {
      const first = running.openLink();
      const second = running.openLink();
      expect(first).not.toBe(second);
      for (const link of [first, second]) {
        expect(link).not.toContain(KEY);
        expect(link).toMatch(new RegExp(`^${running.url}#once=[\\w-]{43}$`));
      }
      const host = `127.0.0.1:${running.port}`;
      const trade = (link: string) =>
        fetch(`${running.url}api/key`, {
          method: 'POST',
          body: JSON.stringify({ once: new URL(link).hash.slice('#once='.length) }),
          headers: { origin: `http://${host}`, 'content-type': 'application/json' },
        });
      const traded = await trade(first);
      expect((await traded.json()).value).toEqual({ key: KEY });
      expect((await trade(first)).status).toBe(403);
    } finally {
      await running.close();
    }
  });
});
