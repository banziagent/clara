// Builds Clara's website (SPEC E2 `pages`, E3 "Landing page") into a folder: the landing page
// from website/ at its root with its assets/, and every page of docs/ rendered to HTML under
// docs/, with the pictures and the recording beside them. The Pages workflow writes Clara's own board into
// board/ of the same folder first, with `clara export --static`; this leaves board/ alone.
//
//   node scripts/site.mjs            into _site/
//   node scripts/site.mjs <folder>   into another folder
//
// Every page it writes is static: no script, no font or anything else from the network, and
// a content security policy that allows none, so even a raw tag in a doc cannot run.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Marked } from 'marked';

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** What a page may load: its own styles and pictures, and nothing else. */
export const POLICY =
  "default-src 'none'; style-src 'self'; img-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'";

/** Where a link out of docs/ goes: the file in the repository on GitHub. */
function repositoryUrl(root) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const url = String(pkg.repository?.url ?? '')
    .replace(/^git\+/, '')
    .replace(/\.git$/, '');
  return `${url}/blob/main/`;
}

const escapeHtml = (text) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** A heading's anchor, made as GitHub makes it, so links written for GitHub land here too. */
export function slug(text) {
  return text
    .toLowerCase()
    .replace(/<[^>]*>/g, '')
    .replace(/&[a-z]+;|&#\d+;/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

/** Every Markdown file under docs/, as paths relative to it with forward slashes. */
function markdownFiles(docs) {
  return readdirSync(docs, { recursive: true })
    .map((entry) => String(entry).split(sep).join('/'))
    .filter((path) => path.endsWith('.md'))
    .sort();
}

/**
 * Where a link in the doc at `from` (relative to docs/) goes on the site: a doc's `.md` becomes
 * its `.html`, a file outside docs/ is shown on GitHub, and anything else stays as written.
 */
export function siteHref(href, from, repository) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('//')) {
    return href;
  }
  const [path = '', anchor] = href.split('#', 2);
  const hash = anchor === undefined ? '' : `#${anchor}`;
  const target = posix.normalize(posix.join(posix.dirname(from), path));
  if (target.startsWith('../')) {
    return `${repository}${target.replace(/^\.\.\//, '')}${hash}`;
  }
  return path.endsWith('.md') ? `${path.slice(0, -3)}.html${hash}` : href;
}

function renderer(docs, from, repository) {
  return new Marked({
    gfm: true,
    async: false,
    renderer: {
      // The docs are written in Markdown; a tag in one is shown as text, never as markup.
      html({ text }) {
        return escapeHtml(text);
      },
      heading({ tokens, depth, text }) {
        const inner = this.parser.parseInline(tokens);
        return `<h${depth} id="${escapeHtml(slug(text))}">${inner}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const titled = title ? ` title="${escapeHtml(title)}"` : '';
        return `<a href="${escapeHtml(siteHref(href, from, repository))}"${titled}>${inner}</a>`;
      },
      image({ href, text, raw }) {
        // A picture the docs do not hold is an example of the Markdown, not a picture: it is
        // shown as written (docs/CLI.md shows what `clara attach` prints).
        const local = !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('//');
        if (local && !existsSync(join(docs, posix.dirname(from), href.split('#')[0] ?? ''))) {
          return `<code>${escapeHtml(raw)}</code>`;
        }
        return `<img src="${escapeHtml(siteHref(href, from, repository))}" alt="${escapeHtml(text)}" loading="lazy">`;
      },
    },
  });
}

/** The page every doc is shown in, sharing the landing page's styles and header. */
function docPage({ title, body, up, home }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}: Clara</title>
<link rel="icon" href="${up}assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${up}assets/site.css">
</head>
<body>
<header class="top">
  <div class="top-inner">
    <a class="brand" href="${up}index.html" aria-label="Clara, home">
      <img class="brand-mark" src="${up}assets/icon.svg" width="28" height="28" alt="">
      <span>Clara</span>
    </a>
    <nav class="top-nav top-nav-docs" aria-label="Site">
      <a href="${up}docs/index.html">Docs</a>
      <a href="${up}board/">Live board</a>
      <a href="${escapeHtml(home)}">GitHub</a>
    </nav>
  </div>
</header>
<main class="doc">
${body}</main>
</body>
</html>
`;
}

/** The first heading of a doc, and the first paragraph after it, for the index. */
function summary(text) {
  const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? 'Untitled';
  const after = text.slice(text.search(/^#\s+/m)).split('\n').slice(1).join('\n');
  const paragraph = after
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .find((block) => block !== '' && !/^[#|>`\-*<]/.test(block));
  const plain = (paragraph ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_]/g, '');
  const sentence = /^(.+?[.:])(\s|$)/.exec(plain)?.[1] ?? plain;
  return { title: title.replace(/`/g, ''), about: sentence };
}

/** The landing page, as written in website/, with its links into the repository made the site's. */
function landing(text) {
  return text
    .replace(/(href|src|srcset)="\.\.\/docs\/([^"]*?)\.md(#[^"]*)?"/g, '$1="docs/$2.html$3"')
    .replaceAll('"../docs/', '"docs/')
    .replaceAll(' ../docs/', ' docs/');
}

/** Builds the site into `out`. Returns the pages it wrote, relative to `out`. */
export function buildSite({ root = here, out }) {
  const docs = join(root, 'docs');
  const repository = repositoryUrl(root);
  const home = repository.replace(/\/blob\/main\/$/, '');
  const written = [];
  mkdirSync(out, { recursive: true });

  for (const name of ['index.html', 'style.css']) rmSync(join(out, name), { force: true });
  for (const name of ['docs', 'assets']) rmSync(join(out, name), { recursive: true, force: true });
  writeFileSync(
    join(out, 'index.html'),
    landing(readFileSync(join(root, 'website', 'index.html'), 'utf8')),
  );
  cpSync(join(root, 'website', 'assets'), join(out, 'assets'), { recursive: true });
  written.push('index.html');

  // The pictures, the recording and anything else the docs show, as they are.
  cpSync(docs, join(out, 'docs'), {
    recursive: true,
    filter: (source) => !source.endsWith('.md'),
  });

  const entries = [];
  for (const path of markdownFiles(docs)) {
    const text = readFileSync(join(docs, path), 'utf8');
    const { title, about } = summary(text);
    const html = `${path.slice(0, -3)}.html`;
    const up = '../'.repeat(path.split('/').length);
    const body = renderer(docs, path, repository).parse(text);
    mkdirSync(dirname(join(out, 'docs', html)), { recursive: true });
    writeFileSync(join(out, 'docs', html), docPage({ title, body, up, home }));
    written.push(`docs/${html}`);
    entries.push({ html, title, about, nested: path.includes('/') });
  }

  const item = ({ html, title, about }) =>
    `<li><a href="${escapeHtml(html)}">${escapeHtml(title)}</a>${about === '' ? '' : `<p>${escapeHtml(about)}</p>`}</li>`;
  const index = [
    '<h1>Docs</h1>',
    `<p>Every page in Clara's <code>docs/</code> folder, as the repository holds it. <a href="STATUS.html">Status</a> says what is built, what is experimental and what is not built.</p>`,
    '<ul class="doc-index">',
    ...entries.filter((entry) => !entry.nested).map(item),
    '</ul>',
    '<h2 id="evidence">Evidence</h2>',
    '<p>What each milestone was checked with, and what was seen.</p>',
    '<ul class="doc-index doc-index-compact">',
    ...entries.filter((entry) => entry.nested).map(item),
    '</ul>',
    '',
  ].join('\n');
  writeFileSync(
    join(out, 'docs', 'index.html'),
    docPage({ title: 'Docs', body: index, up: '../', home }),
  );
  written.push('docs/index.html');
  return written;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const out = resolve(process.argv[2] ?? join(here, '_site'));
  if (!existsSync(join(here, 'website', 'index.html'))) {
    console.error('website/index.html is missing.');
    process.exit(1);
  }
  const pages = buildSite({ out });
  console.log(`Built the site into ${relative(process.cwd(), out) || '.'}: ${pages.length} pages.`);
}
