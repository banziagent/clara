import { describe, expect, it } from 'vitest';
import { fail } from '../../../library/errors.js';
import {
  CONTENT_SECURITY_POLICY,
  isJson,
  isLocalHost,
  isSameOrigin,
  isWrite,
  ONCE_TTL_MS,
  onceTokens,
  sameSecret,
  statusOf,
} from '../../../server/http.js';
import { fc } from '../../helpers/property.js';

describe('isLocalHost', () => {
  it('accepts this machine’s names on the server’s own port, in any case', () => {
    for (const host of ['127.0.0.1:25272', 'localhost:25272', 'LOCALHOST:25272', '[::1]:25272']) {
      expect(isLocalHost(host, 25272), host).toBe(true);
    }
  });

  it('refuses another name, another port, or none: a rebound DNS name is another name', () => {
    for (const host of [
      undefined,
      '',
      'evil.example:25272',
      '127.0.0.1.nip.io:25272',
      'localhost.evil.example:25272',
      '127.0.0.1:25273',
      '127.0.0.1',
      '0.0.0.0:25272',
      '[::ffff:127.0.0.1]:25272',
      'localhost:25272 ',
      'localhost:25272@evil.example',
    ]) {
      expect(isLocalHost(host, 25272), String(host)).toBe(false);
    }
  });

  it('takes a bare name only on port 80, where browsers leave the port out', () => {
    expect(isLocalHost('localhost', 80)).toBe(true);
    expect(isLocalHost('localhost:80', 80)).toBe(true);
    expect(isLocalHost('localhost', 8080)).toBe(false);
  });

  it('accepts nothing it was not built to', () => {
    fc.assert(
      fc.property(fc.string(), (host) => {
        const ok = isLocalHost(host, 4000);
        return (
          !ok || ['127.0.0.1:4000', 'localhost:4000', '[::1]:4000'].includes(host.toLowerCase())
        );
      }),
    );
  });
});

describe('isSameOrigin', () => {
  const headers = (entries: Record<string, string>) => new Headers(entries);

  it('accepts a write from a page of this server', () => {
    expect(isSameOrigin(headers({ origin: 'http://127.0.0.1:25272' }), '127.0.0.1:25272')).toBe(
      true,
    );
    expect(
      isSameOrigin(
        headers({ origin: 'http://localhost:25272', 'sec-fetch-site': 'same-origin' }),
        'localhost:25272',
      ),
    ).toBe(true);
  });

  it('refuses one from anywhere else, or that does not say where it came from', () => {
    const host = '127.0.0.1:25272';
    for (const entries of [
      {},
      { origin: 'null' },
      { origin: 'http://evil.example' },
      { origin: 'https://127.0.0.1:25272' },
      { origin: 'http://localhost:25272' },
      { origin: 'http://127.0.0.1:25273' },
      { origin: 'http://127.0.0.1:25272', 'sec-fetch-site': 'same-site' },
      { origin: 'http://127.0.0.1:25272', 'sec-fetch-site': 'cross-site' },
      { origin: 'http://127.0.0.1:25272', 'sec-fetch-site': 'none' },
    ] as Record<string, string>[]) {
      expect(isSameOrigin(headers(entries), host), JSON.stringify(entries)).toBe(false);
    }
  });
});

describe('the other rules', () => {
  it('knows which methods write', () => {
    expect(['GET', 'HEAD', 'OPTIONS', 'get'].map(isWrite)).toEqual([false, false, false, false]);
    expect(['POST', 'PUT', 'PATCH', 'DELETE', 'post'].map(isWrite)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it('knows JSON when it sees it, and nothing that only looks like it', () => {
    expect(isJson('application/json')).toBe(true);
    expect(isJson('Application/JSON; charset=utf-8')).toBe(true);
    for (const type of [
      null,
      undefined,
      '',
      'text/plain',
      'application/x-www-form-urlencoded',
      'multipart/form-data',
      'application/json-patch+json',
      'text/json',
    ]) {
      expect(isJson(type), String(type)).toBe(false);
    }
  });

  it('compares secrets', () => {
    expect(sameSecret('abc', 'abc')).toBe(true);
    for (const given of ['', 'ab', 'abd', 'abcd', 'ABC'])
      expect(sameSecret(given, 'abc')).toBe(false);
    fc.assert(fc.property(fc.string(), fc.string(), (a, b) => sameSecret(a, b) === (a === b)));
  });

  it('gives a single-use token one use, within a minute', () => {
    let now = 0;
    let n = 0;
    const once = onceTokens(
      () => `token-${++n}`,
      () => now,
    );
    const first = once.mint();
    const second = once.mint();
    expect(first).not.toBe(second);
    expect(once.take('token-9')).toBe(false);
    expect(once.take('')).toBe(false);
    expect(once.take(first)).toBe(true);
    expect(once.take(first)).toBe(false);
    now += ONCE_TTL_MS;
    expect(once.take(second)).toBe(false);
    const third = once.mint();
    now += ONCE_TTL_MS - 1;
    expect(once.take(third)).toBe(true);
  });

  it('gives each refusal a status a browser understands', () => {
    const status = (code: Parameters<typeof fail>[0]) => statusOf(fail(code, 'x', 'y'));
    expect(status('INVALID_INPUT')).toBe(400);
    expect(status('NOT_FOUND')).toBe(404);
    expect(status('NO_BOARD')).toBe(404);
    expect(status('PERSON_ONLY')).toBe(403);
    expect(status('APPROVE_SELF')).toBe(409);
    expect(status('STALE_EDIT')).toBe(409);
    expect(status('CONFLICT')).toBe(409);
    expect(status('INTERNAL')).toBe(500);
  });

  it('lets the page load only its own code, and nothing frame it', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'none'");
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/unsafe-inline|unsafe-eval|\*|https?:/);
  });
});
