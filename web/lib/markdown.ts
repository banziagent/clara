/**
 * Ticket text for the page: `markdown-html.ts` makes the HTML, and DOMPurify checks it again,
 * against a short list of tags and attributes, before it is set. This module is its own chunk,
 * loaded the first time ticket text is shown, so the board's first load carries neither
 * marked nor DOMPurify (C2).
 */
import DOMPurify from 'dompurify';
import { attachmentRef } from '../../library/model/attachments.js';
import { type Rendered, type RenderOptions, renderTicketText } from './markdown-html.js';

export { setTask } from './markdown-html.js';

const ALLOWED_TAGS = [
  'a',
  'blockquote',
  'br',
  'code',
  'del',
  'em',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  // Only ever an attachment, drawn without an address; `showAttachments` gives it one.
  'img',
  'input',
  'li',
  'ol',
  'p',
  'pre',
  'strong',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'ul',
];

const ALLOWED_ATTR = [
  'align',
  'alt',
  'aria-label',
  'checked',
  'class',
  'data-attachment',
  'data-task',
  'disabled',
  'href',
  'rel',
  'start',
  'target',
  'title',
  'type',
];

/**
 * DOMPurify holds every attribute value it does not know to be plain text to this pattern, not
 * only addresses, so it must let a plain word such as `checkbox` or `noopener` through. It is
 * DOMPurify's own default with the schemes cut down to web and mail: a value with no scheme
 * passes, and of those with one, only `http:`, `https:` and `mailto:` do.
 */
const SAFE_VALUE = /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

/** Ticket text as HTML that is safe to set, with its task boxes placed. */
export function renderSafe(source: string, options: RenderOptions = {}): Rendered {
  const { html, tasks } = renderTicketText(source, options);
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP: SAFE_VALUE,
    ALLOW_DATA_ATTR: false,
  });
  return { html: clean, tasks };
}

/** What gives an attachment's image an address the page may load: a `blob:` one. */
export type LoadAttachment = (path: string) => Promise<string>;

/**
 * Gives each attachment image under `holder` the address `load` finds for it. `src` is never in
 * the allowed attributes, so text cannot set one; the only address an image gets is the one
 * set here, from Clara's own server. An image that cannot be loaded keeps showing its alt text.
 */
export function showAttachments(holder: ParentNode, load: LoadAttachment | undefined): void {
  if (load === undefined) return;
  for (const image of holder.querySelectorAll<HTMLImageElement>('img[data-attachment]')) {
    const path = image.dataset.attachment;
    // Held to the attachment pattern again here, so only that one route is ever asked.
    if (path === undefined || attachmentRef(path) === undefined) continue;
    if (image.getAttribute('src') !== null) continue;
    load(path).then(
      (url) => {
        if (image.isConnected) image.src = url;
      },
      () => {
        // The alt text stays in its place, which says what the image was.
      },
    );
  }
}
