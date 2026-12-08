/**
 * The hosted board (D13, D-138) against the fake GitHub: signing in through OAuth, the sealed
 * cookie, writes from other sites, reading a public board without signing in, and MCP over
 * HTTP with a GitHub token.
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { describe, expect, it, vi } from 'vitest';
import { fixedEnv } from '../../../library/env.js';
import { serializeConfig } from '../../../library/format/config.js';
import { hostedApp, hostedOptionsFromEnv, sealer } from '../../../server/hosted.js';
import { makeConfig } from '../../helpers/factory.js';
import { fakeGitHub } from '../../helpers/fake-github.js';
import { localWebhook } from '../../helpers/webhook.js';

const SECRET = 'a-secret-that-is-long-enough-for-the-key-0123456789';
const SITE = 'https://board.example.com';

let made = 0;

function setup(
  options: {
    publicRead?: boolean;
    private?: boolean;
    config?: Parameters<typeof makeConfig>[0];
  } = {},
) {
  const github = fakeGitHub();
  made += 1;
  const repo = `acme/hosted-${made}`;
  github.repo(
    repo,
    { '.clara/config.json': serializeConfig(makeConfig({ key: 'GEN', ...options.config })) },
    { private: options.private ?? true },
  );
  const sam = github.user({ login: 'sam', id: 7, read: [], write: [repo] });
  const env = fixedEnv();
  const app = hostedApp({
    repo,
    branch: 'main',
    path: '.clara',
    clientId: github.oauth.clientId,
    clientSecret: github.oauth.clientSecret,
    secret: SECRET,
    publicRead: options.publicRead ?? false,
    fetch: github.fetch,
    env,
    pollMs: 20,
  });
  const ask = (path: string, init: RequestInit = {}) =>
    app.fetch(new Request(`${SITE}${path}`, init));
  /** Signs in as the holder of `token`, the way a browser does, and gives the session cookie. */
  const signIn = async (token: string) => {
    const started = await ask('/api/auth/login');
    expect(started.status).toBe(302);
    const to = new URL(started.headers.get('location') ?? '');
    const stateCookie = (started.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const code = `code-${Math.random().toString(36).slice(2)}`;
    github.oauth.codes.set(code, token);
    const back = await ask(
      `/api/auth/callback?code=${code}&state=${to.searchParams.get('state')}`,
      { headers: { cookie: stateCookie } },
    );
    return { started, to, stateCookie, back, cookie: sessionCookie(back) };
  };
  return { github, repo, sam, env, app, ask, signIn };
}

function sessionCookie(answer: Response): string {
  const found = answer.headers.getSetCookie().find((line) => line.startsWith('__Host-clara='));
  return (found ?? '').split(';')[0] ?? '';
}

const write = (cookie: string, body: unknown, extra: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: {
    cookie,
    'content-type': 'application/json',
    origin: SITE,
    'sec-fetch-site': 'same-origin',
    ...extra,
  },
  body: JSON.stringify(body),
});

describe('hosted settings', () => {
  const env = {
    CLARA_REPO: 'acme/web',
    GITHUB_CLIENT_ID: 'id',
    GITHUB_CLIENT_SECRET: 'secret',
    CLARA_SECRET: SECRET,
  };

  it('reads them from the environment, with defaults', () => {
    expect(hostedOptionsFromEnv(env)).toMatchObject({
      repo: 'acme/web',
      branch: 'main',
      path: '.clara',
      publicRead: false,
    });
    expect(
      hostedOptionsFromEnv({
        ...env,
        CLARA_BRANCH: 'trunk',
        CLARA_PATH: 'boards/web',
        CLARA_PUBLIC_READ: 'true',
        CLARA_URL: 'https://board.example.com/',
      }),
    ).toMatchObject({ branch: 'trunk', path: 'boards/web', publicRead: true, url: SITE });
  });

  it('refuses missing, malformed or weak ones, naming them', () => {
    expect(() => hostedOptionsFromEnv({})).toThrow(
      /CLARA_REPO, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, CLARA_SECRET/,
    );
    expect(() => hostedOptionsFromEnv({ ...env, CLARA_REPO: 'web' })).toThrow(/CLARA_REPO/);
    expect(() => hostedOptionsFromEnv({ ...env, CLARA_BRANCH: 'a..b' })).toThrow(/CLARA_BRANCH/);
    expect(() => hostedOptionsFromEnv({ ...env, CLARA_SECRET: 'short' })).toThrow(/32 characters/);
  });
});

describe('sealed values', () => {
  it('open only under the same secret and name, and only until they expire', async () => {
    let now = 1_000_000;
    const seal = sealer(SECRET, () => now);
    const sealed = await seal.seal('clara', { t: 'ghu_x', l: 'sam' }, 60);
    expect(sealed).not.toContain('ghu_x');
    expect(await seal.open('clara', sealed)).toEqual({ t: 'ghu_x', l: 'sam' });
    expect(await seal.open('clara-state', sealed)).toBeUndefined();
    expect(await sealer(`${SECRET}!`, () => now).open('clara', sealed)).toBeUndefined();
    const flipped = `${sealed.slice(0, 20)}${sealed[20] === 'A' ? 'B' : 'A'}${sealed.slice(21)}`;
    expect(await seal.open('clara', flipped)).toBeUndefined();
    expect(await seal.open('clara', 'not base64!')).toBeUndefined();
    expect(await seal.open('clara', '')).toBeUndefined();
    expect(await seal.open('clara', undefined)).toBeUndefined();
    now += 61_000;
    expect(await seal.open('clara', sealed)).toBeUndefined();
  });
});

describe('signing in with GitHub', () => {
  it('sends the browser to GitHub with a state it checks on the way back', async () => {
    const { github, ask, signIn, sam } = setup();
    const { started, to, stateCookie, back, cookie } = await signIn(sam);
    expect(to.origin + to.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(to.searchParams.get('client_id')).toBe(github.oauth.clientId);
    expect(to.searchParams.get('redirect_uri')).toBe(`${SITE}/api/auth/callback`);
    expect(to.searchParams.get('state')?.length).toBeGreaterThan(20);
    expect(started.headers.get('set-cookie')).toMatch(
      /^__Host-clara-state=.*HttpOnly; SameSite=Lax; Secure$/,
    );
    expect(stateCookie).not.toContain(to.searchParams.get('state'));
    expect(back.status).toBe(302);
    expect(back.headers.get('location')).toBe('/');
    expect(back.headers.getSetCookie().join('\n')).toMatch(
      /__Host-clara=[^;]+; Path=\/; Max-Age=28800; HttpOnly; SameSite=Lax; Secure/,
    );
    expect(back.headers.getSetCookie().join('\n')).not.toContain(sam);

    const session = await (await ask('/api/session', { headers: { cookie } })).json();
    expect(session.value).toMatchObject({ actor: 'sam', account: { signedIn: true } });
  });

  it('refuses a callback whose state does not match, or that comes back with no cookie', async () => {
    const { github, ask, sam } = setup();
    const started = await ask('/api/auth/login');
    const stateCookie = (started.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    github.oauth.codes.set('c1', sam);
    const wrong = await ask('/api/auth/callback?code=c1&state=forged', {
      headers: { cookie: stateCookie },
    });
    expect(wrong.status).toBe(400);
    expect(await wrong.text()).toContain('Sign-in did not finish');
    expect(sessionCookie(wrong)).toBe('');
    const state = new URL(started.headers.get('location') ?? '').searchParams.get('state');
    const bare = await ask(`/api/auth/callback?code=c1&state=${state}`);
    expect(bare.status).toBe(400);
    // The code was never spent, as no exchange was tried.
    expect(github.oauth.codes.has('c1')).toBe(true);
  });

  it('refuses a code GitHub does not know', async () => {
    const { ask } = setup();
    const started = await ask('/api/auth/login');
    const stateCookie = (started.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const state = new URL(started.headers.get('location') ?? '').searchParams.get('state');
    const back = await ask(`/api/auth/callback?code=nope&state=${state}`, {
      headers: { cookie: stateCookie },
    });
    expect(back.status).toBe(400);
    expect(await back.text()).toContain('GitHub did not accept the sign-in.');
  });

  it('tells someone who cannot read the repository so, and signs them in to nothing', async () => {
    const { github, signIn } = setup();
    const stranger = github.user({ login: 'eve', id: 9, read: [], write: [] });
    const { back, cookie } = await signIn(stranger);
    expect(back.status).toBe(403);
    expect(await back.text()).toContain('This account cannot reach the board');
    expect(cookie).toBe('');
  });

  it('commits as the person signed in, with their own token', async () => {
    const { github, repo, ask, signIn, sam } = setup();
    const { cookie } = await signIn(sam);
    const made = await ask(
      '/api/ops/ticket.create',
      write(cookie, { title: 'Store sign-in tokens' }),
    );
    expect(made.status).toBe(200);
    expect((await made.json()).value.ticket.id).toBe('GEN-1');
    const last = github.log(repo)[0];
    expect(last?.message).toBe('clara: GEN-1 created (sam)');
    expect(last?.author).toBe('sam');
    // Every call to GitHub's API after the token exchange carries the person's own token.
    const api = github.requests.filter((r) => !r.path.startsWith('/login/'));
    expect(api.length).toBeGreaterThan(0);
    expect(api.every((r) => r.auth === `Bearer ${sam}`)).toBe(true);
  });

  it('opens the board read-only to an account GitHub lets read the repository but not push to (D-178)', async () => {
    const { github, repo, ask, signIn } = setup();
    const reader = github.user({ login: 'pat', id: 11, read: [repo], write: [] });
    const { back, cookie } = await signIn(reader);
    expect(back.status).toBe(302);
    expect(cookie).not.toBe('');
    const session = await (await ask('/api/session', { headers: { cookie } })).json();
    expect(session.value).toMatchObject({
      actor: 'pat',
      account: { repo, signedIn: true, canChange: false },
    });
    const listed = await ask('/api/ops/ticket.list', write(cookie, {}));
    expect(listed.status).toBe(200);
    // A change is refused with the reason, before GitHub is asked to make it.
    const before = github.log(repo).length;
    const made = await ask('/api/ops/ticket.create', write(cookie, { title: 'Plan the launch' }));
    expect(made.status).toBe(403);
    const refused = (await made.json()).error;
    expect(refused.code).toBe('NO_ACCESS');
    expect(refused.message).toContain('read access');
    expect(github.log(repo).length).toBe(before);
  });

  it('does not mark an account that can push as read-only', async () => {
    const { ask, signIn, sam } = setup();
    const { cookie } = await signIn(sam);
    const session = await (await ask('/api/session', { headers: { cookie } })).json();
    expect(session.value.account).toEqual({ repo: expect.any(String), signedIn: true });
  });

  it("sends none of the board's webhooks, which only a person's own machine may trust (D14)", async () => {
    const hook = await localWebhook();
    const sent = vi.spyOn(globalThis, 'fetch');
    try {
      const { ask, signIn, sam, github, repo } = setup({
        config: { notify: [{ on: ['created'], webhook: hook.url, format: 'json' }] },
      });
      const { cookie } = await signIn(sam);
      const made = await ask('/api/ops/ticket.create', write(cookie, { title: 'Refunds' }));
      expect(made.status).toBe(200);
      expect(github.log(repo)[0]?.message).toBe('clara: GEN-1 created (sam)');
      await new Promise((done) => setTimeout(done, 50));
      expect(hook.posts).toEqual([]);
      expect(sent).not.toHaveBeenCalled();
    } finally {
      sent.mockRestore();
      await hook.close();
    }
  });

  it('refuses a write from another site, or with no Origin, though the cookie came with it', async () => {
    const { ask, signIn, sam } = setup();
    const { cookie } = await signIn(sam);
    const elsewhere = await ask(
      '/api/ops/ticket.create',
      write(
        cookie,
        { title: 'x' },
        { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
      ),
    );
    expect(elsewhere.status).toBe(403);
    expect((await elsewhere.json()).error.code).toBe('CROSS_SITE');
    const init = write(cookie, { title: 'x' });
    (init.headers as Record<string, string>).origin = '';
    const bare = await ask('/api/ops/ticket.create', {
      ...init,
      headers: { cookie, 'content-type': 'application/json' },
    });
    expect(bare.status).toBe(403);
  });

  it('refuses a tampered or expired cookie as signed out', async () => {
    const { env, ask, signIn, sam } = setup();
    const { cookie } = await signIn(sam);
    const tampered = `${cookie.slice(0, -2)}${cookie.endsWith('A') ? 'B' : 'A'}`;
    const refused = await ask('/api/session', { headers: { cookie: tampered } });
    expect(refused.status).toBe(401);
    expect((await refused.json()).error.code).toBe('NOT_SIGNED_IN');
    env.advance(8 * 60 * 60 * 1000 + 1000);
    expect((await ask('/api/session', { headers: { cookie } })).status).toBe(401);
  });

  it('signs out from the board’s own page only, by clearing the cookie', async () => {
    const { ask, signIn, sam } = setup();
    const { cookie } = await signIn(sam);
    const forged = await ask('/api/auth/logout', {
      method: 'POST',
      headers: { cookie, origin: 'https://evil.example' },
    });
    expect(forged.status).toBe(403);
    const out = await ask('/api/auth/logout', {
      method: 'POST',
      headers: { cookie, origin: SITE, 'sec-fetch-site': 'same-origin' },
    });
    expect(out.status).toBe(303);
    expect(out.headers.get('set-cookie')).toMatch(/^__Host-clara=; Path=\/; Max-Age=0/);
  });

  it('uses a plain cookie name over plain http, as on this machine', async () => {
    const { app, github, sam } = setup();
    const started = await app.fetch(new Request('http://localhost:3000/api/auth/login'));
    expect(started.headers.get('set-cookie')).toMatch(/^clara-state=/);
    expect(started.headers.get('set-cookie')).not.toContain('Secure');
    const to = new URL(started.headers.get('location') ?? '');
    expect(to.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/auth/callback');
    github.oauth.codes.set('c2', sam);
    const back = await app.fetch(
      new Request(
        `http://localhost:3000/api/auth/callback?code=c2&state=${to.searchParams.get('state')}`,
        {
          headers: { cookie: (started.headers.get('set-cookie') ?? '').split(';')[0] ?? '' },
        },
      ),
    );
    expect(back.status).toBe(302);
    expect(back.headers.getSetCookie().some((line) => line.startsWith('clara='))).toBe(true);
  });
});

describe('reading without signing in', () => {
  it('is refused unless the board is public and CLARA_PUBLIC_READ says so', async () => {
    const closed = setup();
    const refused = await closed.ask('/api/session');
    expect(refused.status).toBe(401);
    expect((await refused.json()).error).toMatchObject({ code: 'NOT_SIGNED_IN' });
  });

  it('shows a public board to anyone, and changes nothing for them', async () => {
    const { github, ask } = setup({ publicRead: true, private: false });
    const session = await (await ask('/api/session')).json();
    expect(session.value).toMatchObject({ actor: 'guest', account: { signedIn: false } });
    const listed = await ask('/api/ops/ticket.list', write('', {}));
    expect(listed.status).toBe(200);
    const made = await ask('/api/ops/ticket.create', write('', { title: 'x' }));
    expect(made.status).toBe(401);
    expect((await made.json()).error.code).toBe('NOT_SIGNED_IN');
    expect(github.requests.every((r) => r.auth === null)).toBe(true);
  });

  it('looks at the branch for all its guests at most every two minutes, as GitHub’s allowance with no token is small', async () => {
    const { github, env, ask } = setup({ publicRead: true, private: false });
    const refs = () => github.requests.filter((r) => r.path.includes('/git/ref/')).length;
    for (let reader = 0; reader < 10; reader += 1) {
      expect((await ask('/api/ops/ticket.list', write('', {}))).status).toBe(200);
    }
    expect(refs()).toBe(1);
    env.advance(2 * 60 * 1000);
    await ask('/api/ops/ticket.list', write('', {}));
    expect(refs()).toBe(2);
  });
});

describe('MCP over HTTP', () => {
  async function connect(app: ReturnType<typeof setup>['app'], token: string) {
    const transport = new StreamableHTTPClientTransport(new URL(`${SITE}/api/mcp`), {
      fetch: async (url, init) => app.fetch(new Request(url, init)),
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    });
    const client = new Client(
      { name: 'codex-cli', version: '1.0.0' },
      { versionNegotiation: { mode: 'auto' } },
    );
    await client.connect(transport);
    return client;
  }

  it('serves the tools to a GitHub token, acting with that token', async () => {
    const { github, repo, app, sam } = setup();
    const client = await connect(app, sam);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain('clara_create');
    const made = await client.callTool({
      name: 'clara_create',
      arguments: { title: 'Store sign-in tokens' },
    });
    expect(made.isError).not.toBe(true);
    const last = github.log(repo)[0];
    expect(last?.message).toMatch(/^clara: GEN-1 created \(agent:codex\)$/);
    expect(last?.author).toBe('sam');
    await client.close();
  });

  it('refuses a request with no token, or one GitHub does not know', async () => {
    const { app } = setup();
    const post = (headers: Record<string, string>) =>
      app.fetch(
        new Request(`${SITE}/api/mcp`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            ...headers,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        }),
      );
    const none = await post({});
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toBe('Bearer realm="clara"');
    const unknown = await post({ authorization: 'Bearer ghu_nobody_1' });
    expect(unknown.status).toBe(401);
    expect(await unknown.text()).toContain('GitHub does not accept this token.');
  });

  it('says a rate limit is a rate limit, and does not tell the client to drop its token', async () => {
    const { github, app, sam } = setup();
    github.limit(Date.UTC(2026, 10, 24, 15, 42) / 1000);
    const answer = await app.fetch(
      new Request(`${SITE}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${sam}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    );
    expect(answer.status).toBe(429);
    expect(answer.headers.get('www-authenticate')).toBeNull();
    const text = await answer.text();
    expect(text).toContain('GitHub is limiting how often this token can ask');
    expect(text).not.toContain('does not accept');
    github.restore();
  });

  it('asks GitHub who a token is once in five minutes, not on every call', async () => {
    const { github, app, sam } = setup();
    const client = await connect(app, sam);
    await client.listTools();
    await client.listTools();
    expect(github.requests.filter((r) => r.path === '/user').length).toBe(1);
    await client.close();
  });
});

describe('every answer', () => {
  it('carries the security headers, sign-in pages included', async () => {
    const { ask } = setup();
    for (const path of ['/api/auth/login', '/api/auth/callback', '/api/session']) {
      const answer = await ask(path);
      expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
      expect(answer.headers.get('content-security-policy')).toContain("default-src 'none'");
    }
  });
});
