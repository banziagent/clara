/** How a page takes the key from the link `clara serve` printed (docs/SECURITY-MODEL.md). */
import { describe, expect, it } from 'vitest';
import { KEY_HEADER as SERVER_HEADER } from '../../../server/http.js';
import { KEY_HEADER, KEY_STORE, takeKey } from '../../../web/client/key.js';

const KEY = 'abcdefghijklmnopqrstuvwxyz_0123456789-ABCDE';

function memory(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('takeKey', () => {
  it('takes the key from the link, keeps it, and clears it from the address bar', () => {
    const store = memory();
    const replaced: string[] = [];
    const key = takeKey(
      { hash: `#key=${KEY}`, pathname: '/', search: '' },
      (url) => replaced.push(url),
      store,
    );
    expect(key).toBe(KEY);
    expect(replaced).toEqual(['/#/board']);
    expect(store.data.get(KEY_STORE)).toBe(KEY);
  });

  it('opens the view the link names, and only a plain view name', () => {
    const replaced: string[] = [];
    const store = memory();
    const at = (hash: string) =>
      takeKey({ hash, pathname: '/', search: '' }, (url) => replaced.push(url), store);
    expect(at(`#key=${KEY}&to=projects`)).toBe(KEY);
    expect(at(`#key=${KEY}&to=/../evil`)).toBe(KEY);
    expect(at(`#key=${KEY}&to=projects&x=1`)).toBe(KEY);
    expect(replaced).toEqual(['/#/projects', '/#/board', '/#/board']);
  });

  it('clears a key that is not well formed and does not keep it', () => {
    const store = memory();
    const replaced: string[] = [];
    const key = takeKey(
      { hash: '#key=<script>', pathname: '/board/', search: '?x=1' },
      (url) => replaced.push(url),
      store,
    );
    expect(key).toBeUndefined();
    expect(replaced).toEqual(['/board/?x=1#/board']);
    expect(store.data.size).toBe(0);
  });

  it('clears a key with a broken escape rather than stopping the page', () => {
    // Regression: `%` not followed by two hex digits threw before the page drew anything.
    const store = memory({ [KEY_STORE]: KEY });
    const replaced: string[] = [];
    const key = takeKey(
      { hash: '#key=%zz', pathname: '/', search: '' },
      (url) => replaced.push(url),
      store,
    );
    expect(key).toBeUndefined();
    expect(replaced).toEqual(['/#/board']);
    expect(store.data.get(KEY_STORE)).toBe(KEY);
  });

  it('uses the key this browser kept when the link has none', () => {
    const replaced: string[] = [];
    const key = takeKey(
      { hash: '#/backlog', pathname: '/', search: '' },
      (url) => replaced.push(url),
      memory({ [KEY_STORE]: KEY }),
    );
    expect(key).toBe(KEY);
    expect(replaced).toEqual([]);
  });

  it('ignores a kept key that is not well formed', () => {
    expect(
      takeKey({ hash: '', pathname: '/', search: '' }, () => {}, memory({ [KEY_STORE]: 'short' })),
    ).toBeUndefined();
  });

  it('still works when storage throws, as it does in some private windows', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(takeKey({ hash: `#key=${KEY}`, pathname: '/', search: '' }, () => {}, broken)).toBe(KEY);
    expect(takeKey({ hash: '', pathname: '/', search: '' }, () => {}, broken)).toBeUndefined();
    expect(takeKey({ hash: '', pathname: '/', search: '' }, () => {}, undefined)).toBeUndefined();
  });

  it('sends the key in the header the server reads', () => {
    expect(KEY_HEADER.toLowerCase()).toBe(SERVER_HEADER.toLowerCase());
  });
});
