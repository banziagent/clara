/** The Projects view's own pieces (D-166): the folder it shows, and its two calls. */
import { describe, expect, it } from 'vitest';
import { httpClient } from '../../../web/client/http.js';
import { KEY_HEADER } from '../../../web/client/key.js';
import { shortFolder } from '../../../web/views/projects/projects.js';

describe('shortFolder', () => {
  it('keeps the end of a long path, which names the project, and a short one whole', () => {
    expect(shortFolder('/Users/ada/code/clients/shop/front')).toBe('…/clients/shop/front');
    expect(shortFolder('/srv/shop/front')).toBe('/srv/shop/front');
    expect(shortFolder('C:\\Users\\ada\\code\\shop')).toBe('…\\ada\\code\\shop');
  });
});

describe('the projects calls', () => {
  it('reads the list and asks for one by its board folder, with the key', async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const client = httpClient({
      base: '/',
      key: 'x'.repeat(20),
      fetch: async (url, init = {}) => {
        sent.push({ url: String(url), init });
        const value = String(url).endsWith('open') ? { link: 'http://127.0.0.1:4100/#key=k' } : [];
        return new Response(JSON.stringify({ ok: true, value }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    expect(await client.projects?.()).toEqual([]);
    expect(await client.openProject?.('/w/shop/.clara')).toEqual({
      link: 'http://127.0.0.1:4100/#key=k',
    });
    expect(sent.map((each) => each.url)).toEqual(['/api/projects', '/api/projects/open']);
    const open = sent[1]?.init;
    expect(open?.method).toBe('POST');
    expect(open?.body).toBe(JSON.stringify({ board: '/w/shop/.clara' }));
    expect(new Headers(open?.headers).get(KEY_HEADER)).toBe('x'.repeat(20));
  });
});
