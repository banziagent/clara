/**
 * The Action's calls to GitHub's API (D-133), against a local server standing in for GitHub:
 * what each call sends, what a refusal says, and that the token is in the header and nowhere
 * else.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { gitHubApi, safeAddress } from '../../../cli/github/api.js';
import { ClaraError } from '../../../library/errors.js';
import { VERSION } from '../../../library/version.js';

const TOKEN = 'ghs_16C7e42F292c6912E7710c838347Ae178B4a';

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

let server: Server | undefined;

afterEach(async () => {
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = undefined;
});

/** A stand-in for GitHub that answers each call with `answer` and records what it was sent. */
async function github(
  answer: (seen: Seen) => { status: number; body?: string; headers?: Record<string, string> },
): Promise<{ base: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
    });
    request.on('end', () => {
      const call = {
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        body,
      };
      seen.push(call);
      const { status, body: text = '', headers = {} } = answer(call);
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(text);
    });
  });
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, seen };
}

async function refusal(call: Promise<unknown>): Promise<ClaraError> {
  const error = await call.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ClaraError);
  return error as ClaraError;
}

describe('safeAddress', () => {
  it('takes https anywhere, and plain http only to this machine', () => {
    expect(safeAddress('https://api.github.com')?.host).toBe('api.github.com');
    expect(safeAddress('https://ghe.example.com/api/v3')?.pathname).toBe('/api/v3');
    expect(safeAddress('http://127.0.0.1:8080')?.port).toBe('8080');
    expect(safeAddress('http://localhost:3000/hook')).toBeDefined();
    expect(safeAddress('http://[::1]:3000/hook')).toBeDefined();
    for (const refused of [
      'http://api.github.com',
      'http://127.0.0.1.example.com',
      'ftp://example.com',
      'file:///etc/passwd',
      'https://user:secret@example.com',
      'not an address',
      '',
    ]) {
      expect(safeAddress(refused), refused).toBeUndefined();
    }
  });
});

describe('gitHubApi', () => {
  it('sends the token in the header, with the version and agent GitHub asks for', async () => {
    const { base, seen } = await github(() => ({ status: 200, body: '{"number":7}' }));
    const api = gitHubApi(base, TOKEN);
    expect(await api.call('GET', '/repos/acme/app/pulls/7')).toEqual({ number: 7 });
    expect(await api.call('POST', '/repos/acme/app/issues/7/comments', { body: 'Hi' })).toEqual({
      number: 7,
    });
    expect(seen.map(({ method, url }) => `${method} ${url}`)).toEqual([
      'GET /repos/acme/app/pulls/7',
      'POST /repos/acme/app/issues/7/comments',
    ]);
    expect(seen[0]?.headers).toMatchObject({
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${TOKEN}`,
      'user-agent': `clara/${VERSION}`,
      'x-github-api-version': '2022-11-28',
    });
    expect(seen[0]?.headers['content-type']).toBeUndefined();
    expect(seen[1]?.headers['content-type']).toBe('application/json');
    expect(JSON.parse(seen[1]?.body ?? '')).toEqual({ body: 'Hi' });
    // The token is in the header and nowhere else.
    expect(seen.every(({ url, body }) => !url.includes(TOKEN) && !body.includes(TOKEN))).toBe(true);
  });

  it('keeps the path of an address such as GitHub Enterprise Server’s', async () => {
    const { base, seen } = await github(() => ({ status: 204 }));
    await gitHubApi(`${base}/api/v3/`, TOKEN).call('PATCH', '/repos/acme/app/issues/comments/9', {
      body: 'Updated',
    });
    expect(seen[0]?.url).toBe('/api/v3/repos/acme/app/issues/comments/9');
  });

  it('says what GitHub refused and why, never the token', async () => {
    const { base } = await github(({ url }) =>
      url.includes('missing')
        ? { status: 404, body: '{"message":"Not Found"}' }
        : { status: 502, body: '<html>Bad gateway</html>' },
    );
    const api = gitHubApi(base, TOKEN);
    const missing = await refusal(api.call('GET', '/repos/acme/missing/pages'));
    expect(missing.code).toBe('GITHUB_ERROR');
    expect(missing.message).toBe(
      'GitHub refused GET /repos/acme/missing/pages with 404: Not Found',
    );
    expect(missing.hint).toContain('permission');
    expect(missing.details).toMatchObject({ status: 404 });
    const down = await refusal(api.call('GET', '/repos/acme/app'));
    expect(down.message).toBe('GitHub refused GET /repos/acme/app with 502: Bad Gateway');
    expect(down.hint).toContain('githubstatus.com');
    for (const error of [missing, down]) {
      expect(JSON.stringify({ ...error, message: error.message })).not.toContain(TOKEN);
    }
  });

  it('follows no redirect, which could take the token elsewhere', async () => {
    const { base, seen } = await github(({ url }) =>
      url === '/moved' ? { status: 301, headers: { location: '/elsewhere' } } : { status: 200 },
    );
    const error = await refusal(gitHubApi(base, TOKEN).call('GET', '/moved'));
    expect(error.code).toBe('GITHUB_ERROR');
    expect(error.message).toMatch(/^GitHub could not be reached for GET \/moved: /u);
    expect(seen.map(({ url }) => url)).toEqual(['/moved']);
  });

  it('says so when GitHub cannot be reached', async () => {
    const { base } = await github(() => ({ status: 200 }));
    await new Promise<void>((done) => server?.close(() => done()));
    server = undefined;
    const error = await refusal(gitHubApi(base, TOKEN).call('GET', '/repos/acme/app'));
    expect(error.code).toBe('GITHUB_ERROR');
    expect(error.message).toMatch(/^GitHub could not be reached for GET \/repos\/acme\/app: /u);
  });

  it('refuses an answer too large to read', async () => {
    const { base } = await github(() => ({
      status: 200,
      body: JSON.stringify({ text: 'x'.repeat(4 * 1024 * 1024) }),
    }));
    const error = await refusal(gitHubApi(base, TOKEN).call('GET', '/repos/acme/app/issues'));
    expect(error.message).toBe(
      "GitHub's answer to GET /repos/acme/app/issues is too large to read.",
    );
  });

  it('sends the token only over https, or to this machine', () => {
    expect(() => gitHubApi('http://api.github.com', TOKEN)).toThrow(/must be https/u);
    expect(() => gitHubApi('https://x-access-token:t@api.github.com', TOKEN)).toThrow(
      /must be https/u,
    );
  });

  it('calls only a path of its own on the address it was given', async () => {
    const api = gitHubApi('https://api.github.com', TOKEN, () => {
      throw new Error('no call should be made');
    });
    for (const path of ['repos/acme/app', '//evil.example/x', 'https://evil.example/x']) {
      expect((await refusal(api.call('GET', path))).code).toBe('INTERNAL');
    }
  });
});
