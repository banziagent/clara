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

/** What a code block's language is called above it. */
const LANGUAGES = {
  sh: 'Shell',
  bash: 'Shell',
  shell: 'Shell',
  zsh: 'Shell',
  console: 'Shell',
  powershell: 'PowerShell',
  json: 'JSON',
  jsonc: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  tsx: 'TypeScript',
  js: 'JavaScript',
  javascript: 'JavaScript',
  md: 'Markdown',
  markdown: 'Markdown',
  html: 'HTML',
  css: 'CSS',
  diff: 'Diff',
  sql: 'SQL',
  text: 'Text',
  txt: 'Text',
  http: 'HTTP',
};

/** A shell block with its comments set apart, so the command reads first. */
function shellComments(escaped) {
  return escaped.replace(/(^|[ \t])(#(?![!{])[^\n]*)/gm, '$1<span class="code-comment">$2</span>');
}

/**
 * The Markdown renderer for the doc at `from`. Each heading it writes is added to `headings`,
 * with an anchor made as GitHub makes it, numbered when the doc has the same heading twice.
 */
function renderer(docs, from, repository, headings = []) {
  const used = new Map();
  return new Marked({
    gfm: true,
    async: false,
    renderer: {
      // The docs are written in Markdown; a tag in one is shown as text, never as markup. A
      // comment is a note to whoever edits the file, so the page leaves it out.
      html({ text }) {
        const shown = text.replace(/<!--[\s\S]*?-->/g, '');
        return shown.trim() === '' ? '' : escapeHtml(shown);
      },
      heading({ tokens, depth, text }) {
        const inner = this.parser.parseInline(tokens);
        const base = slug(text);
        const seen = used.get(base) ?? 0;
        used.set(base, seen + 1);
        const id = seen === 0 ? base : `${base}-${seen}`;
        headings.push({ depth, id, html: inner.replace(/<\/?a\b[^>]*>/g, '') });
        return `<h${depth} id="${escapeHtml(id)}">${inner}</h${depth}>\n`;
      },
      code({ text, lang }) {
        const name = (lang ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
        const label = LANGUAGES[name];
        const escaped = escapeHtml(text);
        const shown = label === 'Shell' ? shellComments(escaped) : escaped;
        const pre = `<pre><code${name === '' ? '' : ` class="language-${escapeHtml(name)}"`}>${shown}\n</code></pre>`;
        if (label === undefined) return `<div class="code-block">${pre}</div>\n`;
        return `<div class="code-block"><div class="code-head">${label}</div>${pre}</div>\n`;
      },
      blockquote({ tokens }) {
        return `<blockquote class="callout">${this.parser.parse(tokens)}</blockquote>\n`;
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

/**
 * The docs' sidebar, in reading order: each group, and each doc in it by its path under docs/
 * without `.md`, with the short name the sidebar gives it. A doc not named here is listed under
 * Project records, and the milestones' evidence under Evidence, so every doc has a place.
 */
export const SECTIONS = [
  {
    group: 'Get started',
    docs: [
      ['index', 'Overview'],
      ['GETTING-STARTED', 'Getting started'],
      ['WORKFLOW', 'Day to day'],
      ['CONCEPTS', 'Concepts'],
      ['FAQ', 'Questions'],
    ],
  },
  {
    group: 'Guides',
    docs: [
      ['CONDUCTOR', 'Agents and runs'],
      ['REVIEW', 'Review and landing'],
      ['BRAIN', 'The second brain'],
      ['GITHUB', 'GitHub'],
      ['HOSTED', 'The hosted board'],
      ['NOTIFICATIONS', 'Notifications'],
    ],
  },
  {
    group: 'Reference',
    docs: [
      ['CLI', 'Command line'],
      ['MCP', 'MCP server'],
      ['REST', 'REST API'],
      ['QUERY', 'Query language'],
      ['FORMAT', 'The .clara folder'],
      ['SECURITY-MODEL', 'Security model'],
    ],
  },
  {
    group: 'How Clara is built',
    docs: [
      ['ARCHITECTURE', 'Architecture'],
      ['DESIGN', 'Design'],
      ['BENCHMARKS', 'Benchmarks'],
      ['STATUS', 'Status'],
      ['DECISIONS', 'Decisions'],
      ['VERIFIED', 'Verified facts'],
    ],
  },
  {
    group: 'Project records',
    docs: [
      ['SPEC', 'Spec'],
      ['PLAN', 'Plan'],
      ['PROGRESS', 'Progress'],
      ['ENVIRONMENT', 'Environment'],
      ['LAUNCH-CHECKLIST', 'Launch checklist'],
      ['LAUNCH-POSTS', 'Launch posts'],
      ['FINAL-REPORT', 'Final report'],
      ['README', 'Map of the docs'],
    ],
  },
];

/** Every page in the sidebar's order, each with its group, from the docs there are. */
function contents(entries) {
  const known = new Map(entries.map((entry) => [entry.key, entry]));
  const placed = new Set();
  const groups = [];
  for (const { group, docs } of SECTIONS) {
    const pages = [];
    for (const [key, label] of docs) {
      if (key !== 'index' && !known.has(key)) continue;
      placed.add(key);
      pages.push({ key, label, title: known.get(key)?.title ?? 'Clara documentation' });
    }
    groups.push({ group, pages });
  }
  const rest = entries.filter((entry) => !placed.has(entry.key) && !entry.nested);
  const records = groups.find((each) => each.group === 'Project records');
  for (const entry of rest)
    records?.pages.push({ key: entry.key, label: entry.title, title: entry.title });
  const evidence = entries
    .filter((entry) => entry.nested)
    .map((entry) => ({ key: entry.key, label: entry.title, title: entry.title }));
  if (evidence.length > 0) groups.push({ group: 'Evidence', pages: evidence, folded: true });
  for (const each of groups) for (const page of each.pages) page.group = each.group;
  return groups.filter((each) => each.pages.length > 0);
}

/** The sidebar's links, from the page at `key`, with that page marked as the one shown. */
function sideNav(groups, key, label) {
  const from = '../'.repeat(key.split('/').length - 1);
  const list = (pages) =>
    pages
      .map((page) => {
        const current = page.key === key ? ' aria-current="page"' : '';
        return `<li><a href="${escapeHtml(from + page.key)}.html"${current}>${escapeHtml(page.label)}</a></li>`;
      })
      .join('');
  const blocks = groups.map((each) => {
    const items = `<ul>${list(each.pages)}</ul>`;
    if (each.folded) {
      const open = each.pages.some((page) => page.key === key) ? ' open' : '';
      return `<details class="side-group"${open}><summary>${escapeHtml(each.group)}</summary>${items}</details>`;
    }
    return `<div class="side-group"><p class="side-title">${escapeHtml(each.group)}</p>${items}</div>`;
  });
  return `<nav class="side-nav" aria-label="${escapeHtml(label)}">${blocks.join('')}</nav>`;
}

/** "On this page": the doc's sections, and their subsections when there are not too many. */
function tableOfContents(headings) {
  const h2 = headings.filter((heading) => heading.depth === 2);
  const h3 = headings.filter((heading) => heading.depth === 3);
  const deep = h3.length > 0 && h3.length <= 24;
  const shown = headings.filter((heading) => heading.depth === 2 || (deep && heading.depth === 3));
  if (h2.length + (deep ? h3.length : 0) < 2) return '';
  const items = shown
    .map(
      (heading) =>
        `<li class="toc-${heading.depth}"><a href="#${escapeHtml(heading.id)}">${heading.html}</a></li>`,
    )
    .join('');
  return `<ul class="toc-list">${items}</ul>`;
}

const readingMinutes = (text) => Math.max(1, Math.round(text.split(/\s+/).length / 230));

/**
 * The page every doc is shown in: the landing page's header, the sidebar, the doc with where it
 * sits and how long it takes to read, the previous and next docs, and its sections beside it.
 * On a narrow screen the sidebar and the sections fold into the top of the page. The docs' home
 * has no reading time and no file to edit, so `minutes` and `edit` may be left out.
 *
 * @param {{ key: string, title: string, body: string, up: string, home: string,
 *   groups: any[], headings: any[], minutes?: number, edit?: string }} page
 */
function docPage({ key, title, body, up, home, groups, headings, minutes, edit }) {
  const flat = groups.flatMap((each) => each.pages);
  const at = flat.findIndex((page) => page.key === key);
  const page = flat[at];
  const from = '../'.repeat(key.split('/').length - 1);
  const link = (target) => `${escapeHtml(from + target.key)}.html`;
  const before = at > 0 ? flat[at - 1] : undefined;
  const after = at >= 0 && at < flat.length - 1 ? flat[at + 1] : undefined;
  const pager = [
    before === undefined
      ? '<span></span>'
      : `<a class="pager-link pager-prev" href="${link(before)}" rel="prev"><span class="pager-dir">Previous</span><span class="pager-name">${escapeHtml(before.label)}</span></a>`,
    after === undefined
      ? '<span></span>'
      : `<a class="pager-link pager-next" href="${link(after)}" rel="next"><span class="pager-dir">Next</span><span class="pager-name">${escapeHtml(after.label)}</span></a>`,
  ].join('');
  const toc = tableOfContents(headings);
  const crumbs = [
    key === 'index' ? '' : `<li><a href="${from}index.html">Docs</a></li>`,
    page === undefined || key === 'index' ? '' : `<li>${escapeHtml(page.group)}</li>`,
    `<li aria-current="page">${escapeHtml(page?.label ?? title)}</li>`,
  ].join('');
  const meta = [
    `<span>${escapeHtml(page?.group ?? 'Docs')}</span>`,
    minutes === undefined ? '' : `<span>${minutes} min read</span>`,
    edit === undefined ? '' : `<a href="${escapeHtml(edit)}">Edit on GitHub</a>`,
  ].join('');
  const lead = `<p class="doc-meta">${meta}</p>${
    toc === '' ? '' : `<details class="toc-inline"><summary>On this page</summary>${toc}</details>`
  }`;
  // The meta line and the folded sections go under the doc's title.
  const article = /<\/h1>\n/.test(body)
    ? body.replace(/<\/h1>\n/, `</h1>\n${lead}\n`)
    : lead + body;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}: Clara docs</title>
<link rel="icon" href="${up}assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${up}assets/site.css">
<link rel="stylesheet" href="${up}assets/docs.css">
</head>
<body class="docs-page">
<a class="skip" href="#content">Skip to the doc</a>
<header class="top">
  <div class="top-inner docs-top">
    <a class="brand" href="${up}index.html" aria-label="Clara, home">
      <img class="brand-mark" src="${up}assets/icon.svg" width="28" height="28" alt="">
      <span>Clara</span>
    </a>
    <span class="docs-badge">Docs</span>
    <nav class="top-nav top-nav-docs" aria-label="Site">
      <a href="${up}docs/index.html"${key === 'index' ? ' aria-current="page"' : ''}>Docs</a>
      <a href="${up}board/">Live board</a>
      <a href="${escapeHtml(home)}">GitHub</a>
    </nav>
  </div>
</header>
<div class="docs-shell">
<aside class="docs-side">
${sideNav(groups, key, 'Docs')}
</aside>
<main class="docs-main" id="content">
<details class="docs-menu"><summary>All docs</summary>${sideNav(groups, key, 'Docs, folded')}</details>
<nav class="crumbs" aria-label="Breadcrumb"><ol>${crumbs}</ol></nav>
<article class="doc${key === 'index' ? ' doc-home' : ''}">
${article}</article>
<nav class="pager" aria-label="Previous and next">${pager}</nav>
<footer class="docs-foot">
  <p><a href="${up}index.html">Clara</a>, project management for teams that work with coding agents. Apache License 2.0.</p>
  <p><a href="${escapeHtml(home)}">GitHub</a><a href="${from}STATUS.html">Status</a><a href="${escapeHtml(home)}/blob/main/CHANGELOG.md">Changelog</a></p>
</footer>
</main>
${toc === '' ? '' : `<aside class="docs-toc"><nav aria-label="On this page"><p class="toc-title">On this page</p>${toc}</nav></aside>`}
</div>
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
  return (
    text
      .replace(/(href|src|srcset)="\.\.\/docs\/([^"]*?)\.md(#[^"]*)?"/g, '$1="docs/$2.html$3"')
      // The docs' home by its file, so the link works from disk too, where a folder is a listing.
      .replaceAll('href="../docs/"', 'href="docs/index.html"')
      .replaceAll('"../docs/', '"docs/')
      .replaceAll(' ../docs/', ' docs/')
  );
}

/** A table in a doc scrolls on its own on a narrow screen, not the page. */
function tidy(body) {
  return body
    .replaceAll('<table>', '<div class="table-wrap"><table>')
    .replaceAll('</table>', '</table></div>');
}

/** The steps a new reader takes, in order, each to the doc that has it. */
const START = [
  [
    'Install it',
    'Add Clara to a repository and make a board in one command.',
    'GETTING-STARTED.html#install',
  ],
  [
    'Connect your agent',
    'Give Claude Code, Codex or another agent the board, the skill and the rules.',
    'GETTING-STARTED.html#connect-a-coding-agent',
  ],
  [
    'Plan the work',
    'Turn your idea into epics, stories and sprints in a chat, then apply the plan.',
    'WORKFLOW.html#2-plan-with-a-chat',
  ],
  [
    'Ship a ticket',
    'Open a chat on a ticket, review what it hands in, and approve it.',
    'WORKFLOW.html#4-work-the-tickets',
  ],
];

/** What Clara does, each with the guide that explains it. */
const FEATURES = [
  [
    'The board in your repository',
    'Tickets, sprints and the log are Markdown files in .clara/, versioned with your code. There is no server, database or account.',
    'CONCEPTS.html',
  ],
  [
    'Chats on tickets',
    'clara start opens Claude Code on a ticket, in its own worktree and branch, with the board’s context as its first message.',
    'GETTING-STARTED.html#work-a-ticket-in-a-chat',
  ],
  [
    'Agents on their own',
    'clara work runs agents on every ready ticket, in dependency order, within limits on time, turns and spend.',
    'CONDUCTOR.html',
  ],
  [
    'Review and landing',
    'The board’s checks run on each hand-in. You approve it and it lands as a pull request, or send it back with a note.',
    'REVIEW.html',
  ],
  [
    'A second brain',
    'Every chat, meeting and sprint leaves a linked note, and the next chat starts with the notes that bear on its ticket.',
    'BRAIN.html',
  ],
  [
    'GitHub and the web',
    'Close tickets from commits, publish the board, and work from the browser on 127.0.0.1 or on the hosted board.',
    'GITHUB.html',
  ],
];

/** Things people do often, with the command and the doc that explains it. */
const TASKS = [
  ['Make a board', 'clara init', 'GETTING-STARTED.html#make-a-board'],
  ['Add a ticket', 'clara add "Send sign-in links" --points 3', 'GETTING-STARTED.html#add-tickets'],
  [
    'Open the board in a browser',
    'clara serve --open',
    'GETTING-STARTED.html#open-the-board-in-a-browser',
  ],
  ['Connect Claude Code', 'clara setup claude', 'GETTING-STARTED.html#connect-a-coding-agent'],
  ['Plan from the idea', 'clara plan', 'WORKFLOW.html#2-plan-with-a-chat'],
  ['Start a sprint', 'clara sprint start S3', 'WORKFLOW.html#3-run-a-sprint'],
  ['Open a chat on a ticket', 'clara start 12', 'WORKFLOW.html#in-a-chat'],
  ['Let agents work', 'clara work', 'CONDUCTOR.html'],
  ['See what needs you', 'clara inbox', 'WORKFLOW.html#5-review'],
  ['Approve work', 'clara approve 12', 'REVIEW.html'],
  [
    'Write down a meeting',
    'clara meeting "Sprint 2 planning" --type planning',
    'BRAIN.html#writing-it-down-yourself',
  ],
  ['Find a note', 'clara brain search sign-in', 'BRAIN.html#how-agents-use-it'],
];

/** The docs' front page: what Clara is, where to start, what it does, and every doc. */
function docsHome(entries, groups, headings) {
  const about = new Map(entries.map((entry) => [entry.key, entry.about]));
  const h2 = (id, text) => {
    headings.push({ depth: 2, id, html: escapeHtml(text) });
    return `<h2 id="${id}">${escapeHtml(text)}</h2>`;
  };
  const steps = START.map(
    ([name, text, href]) =>
      `<li><a class="step" href="${href}"><span class="step-name">${escapeHtml(name)}</span><span class="step-text">${escapeHtml(text)}</span></a></li>`,
  ).join('');
  const features = FEATURES.map(
    ([name, text, href]) =>
      `<li><h3><a href="${href}">${escapeHtml(name)}</a></h3><p>${escapeHtml(text)}</p></li>`,
  ).join('');
  const tasks = TASKS.map(
    ([task, command, href]) =>
      `<tr><td>${escapeHtml(task)}</td><td><code>${escapeHtml(command)}</code></td><td><a href="${href}">Read more</a></td></tr>`,
  ).join('');
  const catalog = groups
    .map((each) => {
      const pages = each.pages.filter((page) => page.key !== 'index');
      if (pages.length === 0) return '';
      const compact = each.folded ? ' doc-index-compact' : '';
      const items = pages
        .map((page) => {
          const line = about.get(page.key) ?? '';
          return `<li><a href="${escapeHtml(page.key)}.html">${escapeHtml(page.label)}</a>${line === '' ? '' : `<p>${escapeHtml(line)}</p>`}</li>`;
        })
        .join('');
      const id = slug(each.group);
      return `<h3 id="${id}">${escapeHtml(each.group)}</h3><ul class="doc-index${compact}">${items}</ul>`;
    })
    .join('\n');
  return [
    '<h1>Clara documentation</h1>',
    '<p class="lead">Clara is project management for software teams that work with coding agents. The board is a folder of Markdown files in your repository: tickets, sprints, reviews and the project’s memory, with no server, no database and no account. These pages explain how to set it up, how to use it every day, and how it works.</p>',
    '<div class="home-install"><div class="code-block"><div class="code-head">Shell</div><pre><code class="language-sh">npm install --save-dev clara-ipm\nnpx clara init\nnpx clara serve --open\n</code></pre></div>',
    '<p>The package installs one program under two names, <code>clara</code> and <code>clara-ipm</code>. To try Clara once without installing it, run <code>npx clara-ipm demo</code>.</p></div>',
    h2('start-here', 'Start here'),
    `<ol class="steps">${steps}</ol>`,
    h2('what-clara-does', 'What Clara does'),
    `<ul class="features">${features}</ul>`,
    h2('common-tasks', 'Common tasks'),
    `<div class="table-wrap"><table><thead><tr><th>To do this</th><th>Run</th><th>Guide</th></tr></thead><tbody>${tasks}</tbody></table></div>`,
    '<p>Every command and flag is in the <a href="CLI.html">command line reference</a>. Each one is also an MCP tool for your agent and a REST call for scripts.</p>',
    h2('all-docs', 'All docs'),
    catalog,
    '',
  ].join('\n');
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

  const docsFound = markdownFiles(docs).map((path) => {
    const text = readFileSync(join(docs, path), 'utf8');
    const { title, about } = summary(text);
    return { path, text, title, about, key: path.slice(0, -3), nested: path.includes('/') };
  });
  const groups = contents(docsFound);

  for (const doc of docsFound) {
    const html = `${doc.key}.html`;
    const up = '../'.repeat(doc.path.split('/').length);
    const headings = [];
    const body = tidy(renderer(docs, doc.path, repository, headings).parse(doc.text));
    mkdirSync(dirname(join(out, 'docs', html)), { recursive: true });
    writeFileSync(
      join(out, 'docs', html),
      docPage({
        key: doc.key,
        title: doc.title,
        body,
        up,
        home,
        groups,
        headings: headings.filter((heading) => heading.depth > 1),
        minutes: readingMinutes(doc.text),
        edit: `${repository}docs/${doc.path}`,
      }),
    );
    written.push(`docs/${html}`);
  }

  const headings = [];
  const index = docsHome(docsFound, groups, headings);
  writeFileSync(
    join(out, 'docs', 'index.html'),
    docPage({
      key: 'index',
      title: 'Clara documentation',
      body: index,
      up: '../',
      home,
      groups,
      headings,
    }),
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
