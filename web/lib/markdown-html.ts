/**
 * Ticket text as HTML. Ticket text is written by agents and strangers, so it is treated as
 * hostile (SPEC D15), and this file decides what may come out at all:
 *
 * - Raw HTML in the text is shown as text, never as markup.
 * - A link goes only to an `http`, `https` or `mailto` address, opens in a new tab, and
 *   carries no opener or referrer; any other link is shown as its words.
 * - An image is shown as a link to it, so nothing on the page loads from another host.
 * - Headings start at `<h3>`, under the panel's own title, so the page's outline holds.
 * - Each task box (`- [ ]`) is numbered in the order the text has them, with its source
 *   position found, so ticking one on the page ticks that one in the text.
 *
 * The page puts the result through DOMPurify as well (`markdown.ts`), in case anything here
 * is ever wrong. This half has no DOM, so it is tested in Node.
 */
import { Marked, type Token, type Tokens } from 'marked';

/** HTML for some ticket text, and where each of its task boxes is in that text. */
export interface Rendered {
  html: string;
  /**
   * The offset of each task box's `[` in the text, in the order the boxes are drawn; empty
   * when the boxes could not all be found, which leaves them read-only.
   */
  tasks: number[];
}

export interface RenderOptions {
  /** Task boxes can be ticked; otherwise they only show. */
  tasks?: boolean;
}

const SAFE_HREF = /^(?:https?:\/\/|mailto:)/i;

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** The address a link may use, or nothing when it is not one Clara opens. */
export function safeHref(href: string): string | undefined {
  const trimmed = href.trim();
  if (!SAFE_HREF.test(trimmed)) return undefined;
  try {
    return encodeURI(trimmed).replace(/%25/g, '%');
  } catch {
    return undefined;
  }
}

// The renderer reads what one render needs from here; a render runs start to end in one go.
const state = { base: 3, depth: 1, next: 0, editable: false, label: '' };

const md = new Marked({
  gfm: true,
  breaks: false,
  async: false,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    heading({ tokens, depth }: Tokens.Heading) {
      const level = Math.min(6, state.base + depth - state.depth);
      return `<h${level}>${this.parser.parseInline(tokens)}</h${level}>\n`;
    },
    link({ href, title, tokens }: Tokens.Link) {
      const inner = this.parser.parseInline(tokens);
      const safe = safeHref(href);
      if (safe === undefined) return inner;
      const titled = title ? ` title="${escapeHtml(title)}"` : '';
      return `<a href="${escapeHtml(safe)}"${titled} target="_blank" rel="noopener noreferrer">${inner}</a>`;
    },
    image({ href, text }: Tokens.Image) {
      const words = escapeHtml(text.trim() === '' ? 'Image' : text);
      const safe = safeHref(href);
      if (safe === undefined) return words;
      return `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${words}</a>`;
    },
    listitem(item: Tokens.ListItem) {
      if (!item.task) return false;
      state.label = (item.text.split('\n', 1)[0] ?? '').replace(/[*_`~]/g, '').trim();
      return `<li class="task">${this.parser.parse(item.tokens)}</li>\n`;
    },
    checkbox({ checked }: Tokens.Checkbox) {
      const index = state.next++;
      const label = state.label === '' ? `Task ${index + 1}` : state.label;
      return `<input type="checkbox" data-task="${index}" aria-label="${escapeHtml(label)}"${checked ? ' checked' : ''}${state.editable ? '' : ' disabled'}> `;
    },
  },
});

function listItems(tokens: Token[]): Tokens.ListItem[] {
  const items: Tokens.ListItem[] = [];
  md.walkTokens(tokens, (token) => {
    if (token.type === 'list_item' && (token as Tokens.ListItem).task) {
      items.push(token as Tokens.ListItem);
    }
  });
  return items;
}

/**
 * Where each task box is in the text, in drawing order: each item's first line is looked for
 * after the one before it. Any box not found where its item says leaves them all unplaced.
 */
function placeTasks(source: string, items: readonly Tokens.ListItem[]): number[] {
  const places: number[] = [];
  let from = 0;
  for (const item of items) {
    const first = item.raw.split('\n', 1)[0] ?? '';
    const at = source.indexOf(first, from);
    const box = first.search(/\[[ xX]\]/);
    if (at === -1 || box === -1) return [];
    const offset = at + box;
    const mark = source[offset + 1];
    if ((mark === ' ') === (item.checked === true)) return [];
    places.push(offset);
    from = at + first.length;
  }
  return places;
}

function shallowest(tokens: Token[]): number {
  let depth = 6;
  md.walkTokens(tokens, (token) => {
    if (token.type === 'heading') depth = Math.min(depth, (token as Tokens.Heading).depth);
  });
  return depth;
}

/** Ticket text as HTML, with its task boxes placed. */
export function renderTicketText(source: string, options: RenderOptions = {}): Rendered {
  const text = source.replace(/\r\n?/g, '\n');
  const tokens = md.lexer(text);
  const tasks = placeTasks(text, listItems(tokens));
  state.depth = shallowest(tokens);
  state.next = 0;
  state.label = '';
  state.editable = options.tasks === true && tasks.length > 0;
  const html = md.parser(tokens);
  return { html, tasks: state.editable ? tasks : [] };
}

/**
 * The text with one task box ticked or cleared, or nothing when the box is not where the
 * render placed it (the text changed since): the caller reads the ticket again.
 */
export function setTask(source: string, offset: number, done: boolean): string | undefined {
  const text = source.replace(/\r\n?/g, '\n');
  if (!/^\[[ xX]\]$/.test(text.slice(offset, offset + 3))) return undefined;
  return `${text.slice(0, offset + 1)}${done ? 'x' : ' '}${text.slice(offset + 2)}`;
}
