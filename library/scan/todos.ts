/**
 * `clara scan` (D4): the TODO and FIXME comments in a repository's files, each a ticket to
 * propose. Pure: a file's path and text go in, its comments come out. The CLI walks the files
 * git tracks, and `board.scan` makes the tickets.
 *
 * A comment counts only when TODO or FIXME, in capitals, is its first word: `// TODO: ...`,
 * `# FIXME(ada) ...`, `/* TODO ... *\/`, a line starting with TODO or ` * TODO` inside a block
 * comment opened on an earlier line, `<!-- TODO ... -->` and `-- TODO ...`. Prose that mentions
 * a todo list is not a comment, and neither is a heading in a Markdown file. Which marks open a
 * comment depends on the file's language, told from its name; a file of a language not listed
 * here is read with all of them. A string is not told apart from code, so `"// TODO"` inside a
 * string literal is found too: telling them apart needs a parser for each language, and a
 * person reads the preview before anything reaches the board.
 */

export const SCAN_MARKERS = ['TODO', 'FIXME'] as const;
export type ScanMarker = (typeof SCAN_MARKERS)[number];

/** One comment found in a file. */
export interface FoundComment {
  /** The line it starts on, from 1. */
  line: number;
  marker: ScanMarker;
  /** What it says after the marker, on one line, with spaces collapsed; possibly empty. */
  text: string;
}

/** The longest text kept from one comment: a ticket's title is cut far shorter. */
export const COMMENT_TEXT_MAX = 1000;

type Style = 'slash' | 'block' | 'hash' | 'dash' | 'html';

const SLASH: Style[] = ['slash', 'block'];
const HASH: Style[] = ['hash'];
const DASH: Style[] = ['dash'];
const HTML: Style[] = ['html'];
const EVERY: Style[] = ['slash', 'block', 'hash', 'dash', 'html'];

const BY_EXTENSION: Record<string, Style[]> = {};
function styles(list: Style[], extensions: string): void {
  for (const extension of extensions.split(' ')) BY_EXTENSION[extension] = list;
}
styles(
  SLASH,
  'js jsx mjs cjs ts tsx mts cts c h cc cpp cxx hpp hh cs java kt kts go rs swift scala sc dart groovy gradle proto zig sol scss less jsonc json5 d m mm',
);
styles(['block'], 'css');
styles(
  HASH,
  'py pyi rb sh bash zsh fish pl pm r yaml yml toml cfg conf ini nix ex exs tf hcl jl cr cmake ps1 mk',
);
styles(['hash', 'slash', 'block'], 'php');
styles(DASH, 'sql lua hs elm ada adb ads');
styles(HTML, 'md markdown html htm xml svg xhtml');
styles(['html', 'slash', 'block'], 'vue svelte astro');

const BY_NAME: Record<string, Style[]> = {
  dockerfile: HASH,
  makefile: HASH,
  gnumakefile: HASH,
  rakefile: HASH,
  gemfile: HASH,
  '.gitignore': HASH,
  '.dockerignore': HASH,
  '.editorconfig': HASH,
};

/** The comment marks of the file at `path`, from its name. */
function stylesOf(path: string): Style[] {
  const name = (path.split('/').at(-1) ?? '').toLowerCase();
  const named = BY_NAME[name];
  if (named !== undefined) return named;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return EVERY;
  return BY_EXTENSION[name.slice(dot + 1)] ?? EVERY;
}

/** The marks that start a comment running to the end of the line, by style. */
const LINE_OPENERS: Partial<Record<Style, string>> = {
  slash: '//+!?',
  hash: '#+',
  dash: '--+',
};

/** Block comments, by style: what opens one and what closes it. */
const BLOCKS: Partial<Record<Style, { open: string; close: string }>> = {
  block: { open: '/*', close: '*/' },
  html: { open: '<!--', close: '-->' },
};

const MARKER = `(${SCAN_MARKERS.join('|')})(?![A-Za-z0-9_])`;
/** A line inside a block comment: the marker leads it, maybe after the `*` or `-` of a list. */
const INSIDE_BLOCK = new RegExp(`^[ \\t]*(?:\\*+|-+)?[ \\t]*${MARKER}(.*)$`, 'u');
/** What may follow the marker before the text: `(ada)`, then `:` or a dash. */
const AFTER_MARKER = /^(?:\([^)]*\))?\s*[:\-\u2013\u2014]?\s*/u;

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/** Characters that never belong in a title: controls, line breaks and direction overrides. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/gu;

/** The text after a marker: cut at the block's end, on one line, spaces collapsed, cut short. */
function textAfter(rest: string, close: string | undefined): string {
  let text = rest.replace(AFTER_MARKER, '');
  if (close !== undefined) {
    const end = text.indexOf(close);
    if (end !== -1) text = text.slice(0, end);
  }
  text = text
    .replace(HIDDEN, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/\s*(?:\*\/|-->)\s*$/u, '')
    .trim();
  return [...text].slice(0, COMMENT_TEXT_MAX).join('').trim();
}

interface Reader {
  /** A line comment or a block opened and closed on the line, with the marker first. */
  inline: RegExp;
  blocks: { open: string; close: string }[];
}

const READERS = new Map<string, Reader>();

function readerFor(list: Style[]): Reader {
  const key = list.join(' ');
  const known = READERS.get(key);
  if (known !== undefined) return known;
  const openers = list.flatMap((style) => {
    const line = LINE_OPENERS[style];
    const block = BLOCKS[style];
    return [
      ...(line === undefined ? [] : [line]),
      ...(block === undefined ? [] : [`${escaped(block.open)}[*!-]*`]),
    ];
  });
  const reader = {
    inline: new RegExp(`(${openers.join('|')})[ \\t]*${MARKER}(.*)$`, 'u'),
    blocks: list.flatMap((style) => BLOCKS[style] ?? []),
  };
  READERS.set(key, reader);
  return reader;
}

/** The block comment still open at the end of `line`, given the one open at its start. */
function openAtEnd(
  line: string,
  open: { open: string; close: string } | undefined,
  blocks: { open: string; close: string }[],
): { open: string; close: string } | undefined {
  let at = 0;
  let current = open;
  for (;;) {
    if (current !== undefined) {
      const end = line.indexOf(current.close, at);
      if (end === -1) return current;
      at = end + current.close.length;
      current = undefined;
      continue;
    }
    let first: { open: string; close: string } | undefined;
    let firstAt = -1;
    for (const block of blocks) {
      const found = line.indexOf(block.open, at);
      if (found !== -1 && (firstAt === -1 || found < firstAt)) {
        first = block;
        firstAt = found;
      }
    }
    if (first === undefined) return undefined;
    current = first;
    at = firstAt + first.open.length;
  }
}

/** The TODO and FIXME comments in a file's text, in the order they appear. */
export function findComments(path: string, text: string): FoundComment[] {
  const reader = readerFor(stylesOf(path));
  const found: FoundComment[] = [];
  let open: { open: string; close: string } | undefined;
  const lines = text.split(/\r\n|\n|\r/);
  for (const [index, line] of lines.entries()) {
    const inside = open === undefined ? null : INSIDE_BLOCK.exec(line);
    const match = inside ?? reader.inline.exec(line);
    if (match !== null) {
      const marker = (inside === null ? match[2] : match[1]) as ScanMarker;
      const rest = (inside === null ? match[3] : match[2]) ?? '';
      const opener = inside === null ? (match[1] ?? '') : '';
      const block = inside !== null ? open : reader.blocks.find((b) => opener.startsWith(b.open));
      found.push({ line: index + 1, marker, text: textAfter(rest, block?.close) });
    }
    if (reader.blocks.length > 0) open = openAtEnd(line, open, reader.blocks);
  }
  return found;
}

/** A comment as `board.scan` takes it: where it is and what it says. */
export interface ScanComment extends FoundComment {
  /** The file's path from the top of the repository, with `/`. */
  path: string;
}

// FNV-1a over UTF-16 code units: small and the same everywhere. It only has to tell comments
// apart, not keep anything secret.
function fnv1a(text: string, seed: number): string {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Sixteen hex digits standing for `text`. */
export function textHash(text: string): string {
  return `${fnv1a(text, 0)}${fnv1a(text, 0x9e3779b9)}`;
}

/** The longest an origin may be, as the ticket schema holds it. */
const ORIGIN_MAX = 300;

/**
 * The `origin` of each comment: `scan:<path>#<hash of its text>`, so a comment keeps its
 * ticket while the lines around it move, and the same words in another file are another
 * comment. The second and later comments with the same words in one file add `.2`, `.3` and
 * so on, in the order given. A path's spaces and other characters an origin cannot hold are
 * written as `%XX`; a path too long for an origin is written as its hash.
 */
export function scanOrigins(comments: readonly Pick<ScanComment, 'path' | 'text'>[]): string[] {
  const seen = new Map<string, number>();
  return comments.map(({ path, text }) => {
    const hash = textHash(text);
    const key = `${path}\u0000${hash}`;
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    const suffix = `#${hash}${count > 1 ? `.${count}` : ''}`;
    const written = path.replace(/[^!-~]|%/gu, (character) => encodeURIComponent(character));
    const origin = `scan:${written}${suffix}`;
    return origin.length <= ORIGIN_MAX ? origin : `scan:~${textHash(path)}${suffix}`;
  });
}

/** The longest title Clara gives a ticket it makes from a comment, in characters. */
const TITLE_MAX = 120;

/**
 * A ticket's title for a comment: its words, cut at a word, or the marker and the file. A first
 * word in small letters gets a capital, as a title has; one such as `parseUrl` is code, and is
 * left as written.
 */
export function commentTitle(comment: Pick<ScanComment, 'path' | 'marker' | 'text'>): string {
  const words =
    comment.text === ''
      ? `${comment.marker} in ${comment.path}`
      : comment.text.replace(
          /^[a-z]+(?=[\s,.:;!?]|$)/u,
          (first) => `${first.charAt(0).toUpperCase()}${first.slice(1)}`,
        );
  const characters = [...words.replace(HIDDEN, ' ').replace(/\s+/gu, ' ').trim()];
  if (characters.length <= TITLE_MAX) return characters.join('');
  const cut = characters.slice(0, TITLE_MAX - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
