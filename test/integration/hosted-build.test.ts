/**
 * The hosted board as it ships (M8): the built dist/hosted.js, and Vercel's api/index.mjs on
 * top of it, answering a browser that signs in and changes the board on the fake GitHub.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { serializeConfig } from '../../library/format/config.js';
import { SECURITY_HEADERS } from '../../server/http.js';
import { vercelConfig } from '../../server/vercel.js';
import { makeConfig } from '../helpers/factory.js';
import { fakeGitHub } from '../helpers/fake-github.js';

const root = join(import.meta.dirname, '..', '..');
const SITE = 'https://board.example.com';

interface Built {
  hostedHandler(
    env: Record<string, string | undefined>,
    options?: { web?: string; fetch?: typeof fetch },
  ): (request: Request) => Promise<Response>;
}

const built = (): Promise<Built> => import(pathToFileURL(join(root, 'dist/hosted.js')).href);

describe('the built hosted board', () => {
  it('signs a person in and commits their change, serving the web app beside the API', async () => {
    const { hostedHandler } = await built();
    const github = fakeGitHub();
    github.repo('acme/web', { '.clara/config.json': serializeConfig(makeConfig()) });
    const sam = github.user({ login: 'sam', id: 7, read: [], write: ['acme/web'] });
    const web = mkdtempSync(join(tmpdir(), 'clara-web-'));
    writeFileSync(join(web, 'index.html'), '<!doctype html><title>Clara</title>');
    const handle = hostedHandler(
      {
        CLARA_REPO: 'acme/web',
        GITHUB_CLIENT_ID: github.oauth.clientId,
        GITHUB_CLIENT_SECRET: github.oauth.clientSecret,
        CLARA_SECRET: 'x'.repeat(48),
      },
      { web, fetch: github.fetch },
    );
    const ask = (path: string, init?: RequestInit) => handle(new Request(`${SITE}${path}`, init));

    const page = await ask('/');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<title>Clara</title>');
    expect(page.headers.get('content-security-policy')).toBe(
      SECURITY_HEADERS['Content-Security-Policy'],
    );
    expect((await ask('/api/session')).status).toBe(401);

    const started = await ask('/api/auth/login');
    const state = new URL(started.headers.get('location') ?? '').searchParams.get('state');
    github.oauth.codes.set('c1', sam);
    const back = await ask(`/api/auth/callback?code=c1&state=${state}`, {
      headers: { cookie: (started.headers.get('set-cookie') ?? '').split(';')[0] ?? '' },
    });
    const cookie =
      (back.headers.getSetCookie().find((line) => line.startsWith('__Host-clara=')) ?? '').split(
        ';',
      )[0] ?? '';
    expect(cookie).not.toBe('');
    const made = await ask('/api/ops/ticket.create', {
      method: 'POST',
      headers: { cookie, origin: SITE, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Store sign-in tokens' }),
    });
    expect(made.status).toBe(200);
    expect(github.log('acme/web')[0]).toMatchObject({
      message: 'clara: GEN-1 created (sam)',
      author: 'sam',
    });
  });

  it('answers a deploy with settings missing by naming them, and nothing else', async () => {
    const { hostedHandler } = await built();
    const handle = hostedHandler({ CLARA_REPO: 'acme/web', CLARA_SECRET: 'short' });
    const answer = await handle(new Request(`${SITE}/api/session`));
    expect(answer.status).toBe(500);
    const text = await answer.text();
    expect(text).toContain('GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET');
    expect(text).not.toContain('short');
  });

  it('is what Vercel’s entry exports for every method', async () => {
    const entry = (await import(pathToFileURL(join(root, 'api/index.mjs')).href)) as Record<
      string,
      unknown
    >;
    for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      expect(typeof entry[method]).toBe('function');
    }
    const answer = await (entry.GET as (request: Request) => Promise<Response>)(
      new Request(`${SITE}/api/session`),
    );
    // This process has no hosted settings, so the entry says which are missing.
    expect(answer.status).toBe(500);
    expect(await answer.text()).toContain('CLARA_REPO');
  });

  it('ships a vercel.json whose headers are the server’s', () => {
    expect(readFileSync(join(root, 'vercel.json'), 'utf8')).toBe(vercelConfig());
    const config = JSON.parse(vercelConfig()) as {
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    const all = config.headers.find((rule) => rule.source === '/(.*)');
    expect(Object.fromEntries((all?.headers ?? []).map(({ key, value }) => [key, value]))).toEqual(
      SECURITY_HEADERS,
    );
  });

  it('cannot start a process: nothing it bundles imports one', async () => {
    const { build } = await import('esbuild');
    const result = await build({
      entryPoints: [join(root, 'server/hosted-entry.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      write: false,
      metafile: true,
      logLevel: 'silent',
    });
    const imported = Object.values(result.metafile.inputs).flatMap((input) =>
      input.imports.map((entry) => entry.path),
    );
    expect(imported).not.toContain('node:child_process');
    expect(imported).not.toContain('child_process');
    expect(imported).not.toContain('node:worker_threads');
    expect(Object.keys(result.metafile.inputs).filter((file) => file.startsWith('cli/'))).toEqual(
      [],
    );
  });
});
