/**
 * The static board's page (D12, D-132): the web app's `index.html` with a snapshot written
 * into it as data, and a content security policy of its own, since a static host sends no
 * headers Clara chooses.
 */
import { fail } from '../errors.js';
import { SNAPSHOT_ELEMENT, type Snapshot } from './snapshot.js';

/**
 * The server's policy (D15) with two changes. The page asks nothing of the network, so it may
 * connect nowhere. And `frame-ancestors` is left out: a policy in a meta element cannot set
 * it, so a static host's own headers decide whether the board can be framed.
 */
export const STATIC_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * The snapshot as JSON that is safe inside a script element: every `<` is written as an
 * escape, so no ticket's text can close the element and start markup of its own. The line and
 * paragraph separators are escaped too, for anything that reads the text as script.
 */
export function snapshotJson(snapshot: Snapshot): string {
  return JSON.stringify(snapshot)
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

/** Puts `text` in `html` once, right after `anchor`, or before it with `before`. */
function insert(html: string, anchor: string, text: string, before = false): string {
  const at = html.indexOf(anchor);
  if (at === -1 || html.indexOf(anchor, at + anchor.length) !== -1) {
    throw fail(
      'INVALID_INPUT',
      `The web app's index.html does not have one ${anchor} to write the board after.`,
      'Build the web app again with `npm run build`, or install Clara again.',
    );
  }
  const where = before ? at : at + anchor.length;
  return html.slice(0, where) + text + html.slice(where);
}

/**
 * The web app's `index.html` as the static board: the policy first in the head, so it covers
 * everything the page loads, a title that names the board, and the snapshot at the end of the
 * body as data the browser never runs.
 */
export function staticPage(html: string, snapshot: Snapshot, title: string): string {
  const policy = `\n    <meta http-equiv="Content-Security-Policy" content="${STATIC_CONTENT_SECURITY_POLICY}" />`;
  let page = insert(html, '<meta charset="utf-8" />', policy);
  page = page.replace(/<title>[^<]*<\/title>/u, `<title>${escapeText(title)}</title>`);
  // `</body>` sits two spaces in, so the element lines up with the body's other children.
  const data = `  <script type="application/json" id="${SNAPSHOT_ELEMENT}">${snapshotJson(snapshot)}</script>\n  `;
  return insert(page, '</body>', data, true);
}

function escapeText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
