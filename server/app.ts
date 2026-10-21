/**
 * Clara over HTTP: every operation with the REST door at `POST /api/ops/<name>`, who is
 * calling at `GET /api/session`, the board's changes as they happen at `GET /api/events`, and
 * the web app's files. It knows nothing of sockets or of Node, so the local server runs it and
 * an app that embeds Clara can mount it under a path of its own (C4.9).
 *
 * The local server adds its guards (`local`): the Host must be this machine, a write must come
 * from Clara's own page, and the API answers only a page that sends the key it printed. The
 * link carries the key after `#`, which a browser never sends to a server; the page keeps it
 * and sends it in a header of its own (`KEY_HEADER`).
 */
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { isClaraError } from '../library/errors.js';
import type { Session } from '../library/ops/engine.js';
import { execute } from '../library/ops/engine.js';
import { findOperation } from '../library/ops/registry.js';
import { VERSION } from '../library/version.js';
import type { Assets } from './assets.js';
import {
  BODY_LIMIT,
  isJson,
  isLocalHost,
  isSameOrigin,
  isWrite,
  KEY_HEADER,
  type OnceTokens,
  REFUSALS,
  type Refusal,
  SECURITY_HEADERS,
  sameSecret,
  statusOf,
} from './http.js';
import type { LiveBoard } from './live.js';

/** Who a request acts as, and on which board. */
export interface Caller {
  session: Session;
  /** Always a person: an agent works through MCP (D5). */
  actor: string;
}

export interface LocalGuard {
  /** The secret a page must send, from the link `clara serve` printed. */
  key: string;
  /** The port the server listens on, which the Host header must name. */
  port(): number;
  /** Single-use tokens a page may trade for the key, from the link `--open` hands a browser. */
  once?: OnceTokens;
}

export interface AppOptions {
  /** Who is calling and on which board. Throws a ClaraError to turn the request away. */
  caller(request: Request): Caller | Promise<Caller>;
  /** The built web app. Without it, the API is served alone. */
  assets?: Assets;
  /** The board's changes as they happen, for `GET /api/events`. */
  live?: (caller: Caller) => LiveBoard;
  /** The local server's guards. An app that embeds Clara brings its own instead. */
  local?: LocalGuard;
  /** Told of anything that escaped an operation and was not a ClaraError: a bug. */
  onBug?(error: unknown): void;
}

function refuse(c: Context, refusal: Refusal): Response {
  const { status, message, hint } = REFUSALS[refusal];
  if (c.req.path.startsWith('/api/')) {
    return c.json({ ok: false, error: { code: refusal, message, hint } }, status);
  }
  return c.text(`${message}\n${hint}\n`, status);
}

export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  const { local } = options;

  app.use(async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.res.headers.set(name, value);
  });

  if (local !== undefined) {
    app.use(async (c, next) => {
      const host = c.req.header('host');
      if (!isLocalHost(host, local.port())) return refuse(c, 'HOST_NOT_LOCAL');
      if (isWrite(c.req.method) && !isSameOrigin(c.req.raw.headers, host as string)) {
        return refuse(c, 'CROSS_SITE');
      }
      // Trading a single-use token for the key is the one call made before the page has it.
      const trading = c.req.method === 'POST' && c.req.path === '/api/key';
      if (c.req.path.startsWith('/api/') && !trading) {
        const held = c.req.header(KEY_HEADER);
        if (held === undefined) return refuse(c, 'NO_KEY');
        if (!sameSecret(held, local.key)) return refuse(c, 'WRONG_KEY');
      }
      return next();
    });
  }

  // A refusal from an operation, or from `caller`, carries its code and hint. Anything else
  // is a bug: whoever runs the server is told, and the page gets no details of it.
  const answerError = (error: Error, c: Context): Response => {
    if (isClaraError(error)) {
      const { code, message, hint, details } = error;
      return c.json({ ok: false, error: { code, message, hint, details } }, statusOf(error) as 400);
    }
    options.onBug?.(error);
    return c.json(
      {
        ok: false,
        error: {
          code: 'INTERNAL',
          message: 'Clara hit a bug and did not finish this.',
          hint: 'The terminal or log of the server running Clara shows what went wrong. Please report it.',
        },
      },
      500,
    );
  };
  app.onError(answerError);

  const api = new Hono();
  api.onError(answerError);
  api.use(async (c, next) => {
    await next();
    c.res.headers.set('Cache-Control', 'no-store');
  });

  if (local !== undefined) {
    api.post(
      '/key',
      bodyLimit({ maxSize: 1024, onError: (c) => refuse(c, 'TOO_LARGE') }),
      async (c) => {
        if (!isJson(c.req.header('content-type'))) return refuse(c, 'NOT_JSON');
        let once: unknown;
        try {
          once = (JSON.parse(await c.req.text()) as { once?: unknown }).once;
        } catch {
          return refuse(c, 'BAD_JSON');
        }
        if (typeof once !== 'string' || local.once === undefined || !local.once.take(once)) {
          return refuse(c, 'LINK_USED');
        }
        return c.json({ ok: true, value: { key: local.key } });
      },
    );
  }

  api.get('/session', async (c) => {
    const caller = await options.caller(c.req.raw);
    return c.json({ ok: true, value: { actor: caller.actor, version: VERSION } });
  });

  api.post(
    '/ops/:name',
    async (c, next) => {
      if (!isJson(c.req.header('content-type'))) return refuse(c, 'NOT_JSON');
      return next();
    },
    bodyLimit({ maxSize: BODY_LIMIT, onError: (c) => refuse(c, 'TOO_LARGE') }),
    async (c) => {
      const operation = findOperation(c.req.param('name'));
      if (operation === undefined || !operation.doors.includes('rest')) {
        return refuse(c, 'NO_OPERATION');
      }
      let input: unknown;
      try {
        input = JSON.parse(await c.req.text());
      } catch {
        return refuse(c, 'BAD_JSON');
      }
      const { session, actor } = await options.caller(c.req.raw);
      const result = await execute(operation, session, actor, input);
      return c.json({
        ok: true,
        value: result.value,
        version: result.version,
        changed: result.changed,
        warnings: result.warnings,
      });
    },
  );
  api.all('/ops/:name', (c) => refuse(c, 'WRONG_METHOD'));

  if (options.live !== undefined) {
    const live = options.live;
    api.get('/events', async (c) => live(await options.caller(c.req.raw)).stream(c.req.raw));
  }

  app.route('/api', api);

  const assets = options.assets;
  app.on(['GET', 'HEAD'], '*', (c) => {
    const asset = assets?.get(c.req.path === '/' ? '/index.html' : c.req.path);
    if (assets === undefined && c.req.path === '/') {
      return c.text(
        'The web app is not built.\nRun `npm run build` in the Clara repository, or install Clara from npm.\n',
        503,
      );
    }
    if (asset === undefined) return c.text('Not found.\n', 404);
    c.header('ETag', asset.etag);
    c.header('Cache-Control', asset.immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (c.req.header('if-none-match') === asset.etag) return c.body(null, 304);
    c.header('Content-Type', asset.type);
    return c.body(asset.body as Uint8Array<ArrayBuffer>);
  });

  return app;
}
