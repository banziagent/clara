/**
 * The static board's page (D-132): the web app's index.html with a policy of its own and the
 * snapshot as data. Ticket text is written by strangers (D15), so nothing in it may close the
 * data element or reach the page as markup.
 */
import { describe, expect, it } from 'vitest';
import { SNAPSHOT_ELEMENT, type Snapshot } from '../../../library/export/snapshot.js';
import {
  STATIC_CONTENT_SECURITY_POLICY,
  snapshotJson,
  staticPage,
} from '../../../library/export/static.js';
import { fc } from '../../helpers/property.js';

const HTML = [
  '<!doctype html>',
  '<html lang="en">',
  '  <head>',
  '    <meta charset="utf-8" />',
  '    <title>Clara</title>',
  '    <script type="module" crossorigin src="./assets/main-abc123.js"></script>',
  '  </head>',
  '  <body>',
  '    <div id="clara"></div>',
  '  </body>',
  '</html>',
].join('\n');

function snapshotWith(text: string): Snapshot {
  return {
    format: 1,
    at: '2026-11-16T09:00:00.000Z',
    clara: '0.7.0',
    board: { config: { name: text } },
    events: [
      {
        v: 1,
        id: '01J',
        ts: '2026-11-16T09:00:00Z',
        actor: 'sherwin',
        kind: 'note',
        data: { text },
      },
    ],
    answers: {},
  };
}

describe('the static board page', () => {
  it('writes ticket text that cannot close the data element or start markup', () => {
    const hostile = '</script><script>alert(1)</script><!-- \u2028\u2029 </SCRIPT >';
    const json = snapshotJson(snapshotWith(hostile));
    expect(json).not.toMatch(/</u);
    expect(json).not.toMatch(/[\u2028\u2029]/u);
    expect(JSON.parse(json)).toEqual(snapshotWith(hostile));
  });

  it('round-trips any text, and never writes a <', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 60 }), (text) => {
        const json = snapshotJson(snapshotWith(text));
        expect(json.includes('<')).toBe(false);
        expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(snapshotWith(text))));
      }),
    );
  });

  it('puts its policy first in the head, so it covers everything the page loads', () => {
    const page = staticPage(HTML, snapshotWith('Ledger'), 'Ledger · Clara');
    const policy = page.indexOf('http-equiv="Content-Security-Policy"');
    expect(policy).toBeGreaterThan(page.indexOf('<meta charset="utf-8" />'));
    expect(policy).toBeLessThan(page.indexOf('<title>'));
    expect(policy).toBeLessThan(page.indexOf('<script'));
    expect(page).toContain(`content="${STATIC_CONTENT_SECURITY_POLICY}"`);
  });

  it('lets the page reach nothing on the network and run no script of its own', () => {
    expect(STATIC_CONTENT_SECURITY_POLICY).toContain("connect-src 'none'");
    expect(STATIC_CONTENT_SECURITY_POLICY).toContain("script-src 'self'");
    expect(STATIC_CONTENT_SECURITY_POLICY).not.toContain('unsafe');
    // A policy in a meta element cannot set this; the host's headers decide.
    expect(STATIC_CONTENT_SECURITY_POLICY).not.toContain('frame-ancestors');
  });

  it('names the board in the title, as text', () => {
    const page = staticPage(HTML, snapshotWith('x'), 'R&D <beta> · Clara');
    expect(page).toContain('<title>R&amp;D &lt;beta&gt; · Clara</title>');
    expect(page).not.toContain('<title>Clara</title>');
  });

  it('writes the snapshot once, at the end of the body, as data the browser never runs', () => {
    const snapshot = snapshotWith('</script><img src=x onerror=alert(1)>');
    const page = staticPage(HTML, snapshot, 'Ledger · Clara');
    const open = `<script type="application/json" id="${SNAPSHOT_ELEMENT}">`;
    const start = page.indexOf(open);
    expect(start).toBeGreaterThan(page.indexOf('<div id="clara"></div>'));
    expect(page.indexOf(open, start + 1)).toBe(-1);
    const end = page.indexOf('</script>', start);
    expect(page.slice(end)).toMatch(/^<\/script>\s*<\/body>/u);
    expect(JSON.parse(page.slice(start + open.length, end))).toEqual(snapshot);
    expect(page).not.toContain('<img');
  });

  it('refuses a page it cannot place the board in, rather than write half of one', () => {
    for (const html of [
      HTML.replace('<meta charset="utf-8" />', '<meta charset=utf-8>'),
      HTML.replace('</body>', ''),
      HTML.replace('</body>', '</body></body>'),
    ]) {
      expect(() => staticPage(html, snapshotWith('x'), 'Ledger · Clara')).toThrow(
        expect.objectContaining({ code: 'INVALID_INPUT' }),
      );
    }
  });
});
