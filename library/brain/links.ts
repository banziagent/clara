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
