/**
 * The links between notes in the vault (D-165): `[[wikilinks]]` as Obsidian writes them, and
 * the ticket ids a note names in passing. Code is not text: a link inside a fenced block or
 * inline code is not a link, as in Obsidian.
 */

export interface WikiLink {
  /** What the link names: `Phase 1`, `docs/idea`, `CLA-12`. */
  target: string;
  /** `[[Phase 1#Exit]]` links to a heading in the note. */
  heading?: string;
  /** `[[Phase 1|the first phase]]` shows other words. */
  alias?: string;
}

/** Text with fenced code blocks and inline code blanked out, keeping its length and lines. */
export function withoutCode(text: string): string {
  const lines = text.split('\n');
  let fence: string | undefined;
  const out = lines.map((line) => {
    const open = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence !== undefined) {
      if (open !== null && open[1]?.[0] === fence[0] && (open[1]?.length ?? 0) >= fence.length) {
        fence = undefined;
      }
      return '';
    }
    if (open !== null) {
      fence = open[1];
      return '';
    }
    return line.replace(/(`+)[^`]*?\1/g, (code) => ' '.repeat(code.length));
  });
  return out.join('\n');
}

const WIKILINK = /!?\[\[([^[\]\n]{1,300})\]\]/g;

/** Every `[[wikilink]]` in the text, in order, code left out. Embeds (`![[…]]`) count too. */
export function wikilinks(text: string): WikiLink[] {
  const links: WikiLink[] = [];
  for (const match of withoutCode(text).matchAll(WIKILINK)) {
    const inner = match[1] as string;
    const bar = inner.indexOf('|');
    const head = bar === -1 ? inner : inner.slice(0, bar);
    const alias = bar === -1 ? undefined : inner.slice(bar + 1).trim();
    const hash = head.indexOf('#');
    const target = (hash === -1 ? head : head.slice(0, hash)).trim();
    const heading = hash === -1 ? undefined : head.slice(hash + 1).trim();
    if (target === '') continue;
    links.push({
      target,
      ...(heading ? { heading } : {}),
      ...(alias ? { alias } : {}),
    });
  }
  return links;
}

/**
 * The text with every `[[wikilink]]` that `names` picks pointing at `target` instead, keeping
 * its heading, its other words and its `!`. Code is left as it is, as it holds no links.
 */
export function relinked(text: string, names: (target: string) => boolean, target: string): string {
  const plain = withoutCode(text);
  let out = '';
  let at = 0;
  for (const match of plain.matchAll(WIKILINK)) {
    const inner = match[1] as string;
    const bar = inner.indexOf('|');
    const head = bar === -1 ? inner : inner.slice(0, bar);
    const hash = head.indexOf('#');
    const old = (hash === -1 ? head : head.slice(0, hash)).trim();
    if (old === '' || !names(old)) continue;
    const start = (match.index as number) + match[0].indexOf('[[') + 2;
    out += text.slice(at, start) + target + inner.slice(hash === -1 ? head.length : hash);
    at = start + inner.length;
  }
  return at === 0 ? text : out + text.slice(at);
}

/** The ticket ids of the board's key a text names, such as `CLA-12`, once each, code left out. */
export function ticketMentions(text: string, key: string): string[] {
  const pattern = new RegExp(`(?<![A-Za-z0-9_-])${key}-[1-9][0-9]{0,8}(?![A-Za-z0-9_])`, 'g');
  return [...new Set(withoutCode(text).match(pattern) ?? [])];
}

/** `phases/Phase 1.md` → `Phase 1`. */
export function noteName(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return base.toLowerCase().endsWith('.md') ? base.slice(0, -3) : base;
}

/**
 * Finds the note a link names, as Obsidian does: a link with a folder matches the end of a
 * path; a bare name matches any note of that name, the one nearest the top of the vault first,
 * then the first by path. Case does not matter.
 */
export function linkResolver(paths: readonly string[]): (target: string) => string | undefined {
  const byName = new Map<string, string[]>();
  const sorted = [...paths].sort(
    (a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b, 'en'),
  );
  for (const path of sorted) {
    const name = noteName(path).toLowerCase();
    const list = byName.get(name);
    if (list === undefined) byName.set(name, [path]);
    else list.push(path);
  }
  const exact = new Map(sorted.map((path) => [path.toLowerCase(), path]));
  return (raw) => {
    const target = raw.replace(/\\/g, '/').replace(/^\.?\//, '');
    const lower = target.toLowerCase();
    const direct = exact.get(lower) ?? exact.get(`${lower}.md`);
    if (direct !== undefined) return direct;
    const name = noteName(lower);
    const candidates = byName.get(name);
    if (candidates === undefined) return undefined;
    if (!lower.includes('/')) return candidates[0];
    const tail = lower.endsWith('.md') ? lower : `${lower}.md`;
    return candidates.find((path) => path.toLowerCase().endsWith(`/${tail}`));
  };
}

const MARKDOWN_LINK = /!?\[[^\]\n]{0,300}\]\(\s*<?([^()\s<>]{1,400})>?(?:\s+"[^"\n]*")?\s*\)/g;

/**
 * The places a note's Markdown links lead within the project, such as `[the spec](SPEC.md)`,
 * in order and once each, code left out. A link to a web address, an e-mail or a heading of the
 * same note is not a place; a link's own heading and query are dropped.
 */
export function markdownLinks(text: string): string[] {
  const found = new Set<string>();
  for (const match of withoutCode(text).matchAll(MARKDOWN_LINK)) {
    let href = match[1] as string;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('//')) {
      continue;
    }
    href = href.replace(/[?#].*$/, '');
    try {
      href = decodeURI(href);
    } catch {
      // A link whose escapes do not read is kept as it is written.
    }
    if (href !== '') found.add(href);
  }
  return [...found];
}

/**
 * Where a link from a file leads, both paths from the top of the repository: `docs/SPEC.md`
 * linking `../README.md` leads to `README.md`. Undefined for a link that climbs out of the
 * repository, or names it whole.
 */
export function joinRepoPath(from: string, href: string): string | undefined {
  const base = href.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const part of href.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (base.length === 0) return undefined;
      base.pop();
    } else {
      base.push(part);
    }
  }
  return base.length === 0 ? undefined : base.join('/');
}

/** A path with a folder and a file name with an extension: `library/model/schemas.ts`. */
const CODE_PATH =
  /(?<![\w./@:-])((?:[A-Za-z0-9_][\w.-]{0,100}\/){1,12}[A-Za-z0-9_][\w.-]{0,100}\.[A-Za-z0-9]{1,8})(?![\w/-])/g;

/** The most paths read from one note, so a pasted listing cannot make thousands of nodes. */
export const CODE_MENTIONS_LIMIT = 200;

/**
 * The repository paths a text names in passing, such as `library/model/schemas.ts` or
 * `cli/run.ts:291`, once each, code included: a path is most often written as code. Whether
 * each is a file of the repository is for the caller to ask.
 */
export function codeMentions(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(CODE_PATH)) {
    const path = (match[1] as string).replace(/\.+$/, '');
    if (path.split('/').some((part) => part === '..' || part.startsWith('.'))) continue;
    found.add(path);
    if (found.size >= CODE_MENTIONS_LIMIT) break;
  }
  return [...found];
}
