/**
 * Ticket text as HTML. Ticket text is written by agents and strangers, so it is treated as
 * hostile (SPEC D15), and this file decides what may come out at all:
 *
 * - Raw HTML in the text is shown as text, never as markup.
 * - A link goes only to an `http`, `https` or `mailto` address, opens in a new tab, and
 *   carries no opener or referrer; any other link is shown as its words.
 * - An image is shown as a link to it, so nothing on the page loads from another host. The
 *   one exception is an attachment of this board (`attachments/GEN-12/shot.png`, D14): it is
 *   drawn as an `<img>` with no address at all, and the page fills one in from Clara's own
 *   server (`markdown.ts`). The name is held to the attachment pattern first, so nothing else
 *   can reach that server through it.
 * - Headings start at `<h3>`, under the panel's own title, so the page's outline holds.
 * - Each task box (`- [ ]`) is numbered in the order the text has them, with its source
 *   position found, so ticking one on the page ticks that one in the text.
 * - A note's `[[wikilink]]` (D-165) becomes a link only when the page says where it goes, and
 *   only to a place on this page (`#/…`), never in a new tab; otherwise it stays its words.
 *
 * The page puts the result through DOMPurify as well (`markdown.ts`), in case anything here
 * is ever wrong. This half has no DOM, so it is tested in Node.
 */
import { Marked, type Token, type Tokens } from 'marked';
import { attachmentRef } from '../../library/model/attachments.js';

/** HTML for some ticket text, and where each of its task boxes is in that text. */
export interface Rendered {
  html: string;
  /**
   * The offset of each task box's `[` in the text, in the order the boxes are drawn; empty
   * when the boxes could not all be found, which leaves them read-only.
   */
  tasks: number[];
}

/** Where a `[[wikilink]]` goes on this page, and whether the note it names is not there yet. */
export interface WikiTarget {
  href: string;
  ghost: boolean;
}

export interface RenderOptions {
  /** Task boxes can be ticked; otherwise they only show. */
  tasks?: boolean;
  /** Finds where each `[[wikilink]]` goes. Without it, a wikilink is shown as written. */
  wikilink?: (target: string) => WikiTarget;
}

interface WikiToken {
  type: 'wikilink';
  raw: string;
  inner: string;
}

const WIKILINK = /^!?\[\[([^[\]\n]{1,300})\]\]/;

/** A wikilink as a link to a place on this page, or as its words. */
function wikilinkHtml(inner: string): string {
  const bar = inner.indexOf('|');
  const head = bar === -1 ? inner : inner.slice(0, bar);
  const alias = bar === -1 ? '' : inner.slice(bar + 1).trim();
  const hash = head.indexOf('#');
  const target = (hash === -1 ? head : head.slice(0, hash)).trim();
  const words = escapeHtml(alias !== '' ? alias : head.trim().replace('#', ' › '));
  const found = target === '' ? undefined : state.wikilink?.(target);
  // Only a place on this page: a link that leaves it is not a wikilink's to make.
  if (found === undefined || !found.href.startsWith('#/')) return words;
  const ghost = found.ghost ? ' wikilink-ghost' : '';
  return `<a href="${escapeHtml(found.href)}" class="wikilink${ghost}">${words}</a>`;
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
const state: {
  base: number;
  depth: number;
  next: number;
  editable: boolean;
  label: string;
  wikilink: RenderOptions['wikilink'];
} = { base: 3, depth: 1, next: 0, editable: false, label: '', wikilink: undefined };

const md = new Marked({
  gfm: true,
  breaks: false,
  async: false,
  extensions: [
    {
      name: 'wikilink',
      level: 'inline',
      start(src: string) {
        if (state.wikilink === undefined) return undefined;
        const at = src.indexOf('[[');
        return at === -1 ? undefined : at > 0 && src[at - 1] === '!' ? at - 1 : at;
      },
      tokenizer(src: string) {
        if (state.wikilink === undefined) return undefined;
        const match = WIKILINK.exec(src);
        if (match === null) return undefined;
        return { type: 'wikilink', raw: match[0], inner: match[1] as string };
      },
      renderer(token) {
        return wikilinkHtml((token as unknown as WikiToken).inner);
      },
    },
  ],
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
      const ref = attachmentRef(href.trim());
      if (ref !== undefined) {
        const path = `attachments/${ref.id}/${ref.name}`;
        return `<img class="attachment" alt="${words}" data-attachment="${path}">`;
      }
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
 * Looks for each of `items`' boxes between `from` and `end`, in order: an item's first line,
 * after the one before it. False when one is not there, or its mark is not the item's.
 */
function search(
  source: string,
  from: number,
  end: number,
  items: readonly Tokens.ListItem[],
  places: number[],
): boolean {
  let after = from;
  for (const item of items) {
    const first = item.raw.split('\n', 1)[0] ?? '';
    const at = source.indexOf(first, after);
    const box = first.search(/\[[ xX]\]/);
    if (at === -1 || at + first.length > end || box === -1) return false;
    const offset = at + box;
    if ((source[offset + 1] === ' ') === (item.checked === true)) return false;
    places.push(offset);
    after = at + first.length;
  }
  return true;
}

/**
 * Where each task box is in the text, in drawing order. The text is the blocks the lexer
 * read, one after another, and the items of a list one after another, so each box is looked
 * for only inside its own block and its own item: never in code or HTML before it that has
 * the same words. Any box not found where its item says leaves them all unplaced.
 */
function placeTasks(source: string, tokens: readonly Token[]): number[] {
  const places: number[] = [];
  let at = 0;
  for (const token of tokens) {
    if (!source.startsWith(token.raw, at)) return [];
    const end = at + token.raw.length;
    if (token.type === 'list') {
      let start = at;
      for (const item of (token as Tokens.List).items) {
        if (!source.startsWith(item.raw, start)) return [];
        const next = start + item.raw.length;
        if (!search(source, start, next, listItems([item]), places)) return [];
        start = next;
      }
    } else if (!search(source, at, end, listItems([token]), places)) return [];
    at = end;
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
  state.wikilink = options.wikilink;
  const tokens = md.lexer(text);
  const tasks = placeTasks(text, tokens);
  state.depth = shallowest(tokens);
  state.next = 0;
  state.label = '';
  state.editable = options.tasks === true && tasks.length > 0;
  const html = md.parser(tokens);
  state.wikilink = undefined;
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
