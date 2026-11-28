/**
 * The website (SPEC E2 `pages`, E3 "Landing page"): website/ and the docs rendered by
 * scripts/site.mjs. Every page is static and loads nothing from the network, its claims are
 * the README's, and every link and picture on it leads somewhere on the site, except the board
 * the Pages workflow writes beside it.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error: a plain script, type-checked by the scripts gate, not this project.
import { buildSite, POLICY, siteHref, slug } from '../../../scripts/site.mjs';
import { removeDir, sharedTempDir, tempDir } from '../../helpers/tmp.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const landing = read('website/index.html');
const styles = read('website/assets/site.css');
const REPOSITORY = 'https://github.com/sherwinvishesh/clara/blob/main/';

/** Every `href`, `src`, `srcset` and `poster` in a page, in the order they appear. */
function references(html: string): string[] {
  return [...html.matchAll(/\b(?:href|src|srcset|poster)="([^"]*)"/g)].map(
    (match) => match[1] ?? '',
  );
}

const external = (ref: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith('//');

/** Every file under `dir`, relative to it, with forward slashes. */
function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true })
    .map((entry) => String(entry).split(sep).join('/'))
    .filter((path) => statSync(join(dir, path)).isFile());
}

describe('website/index.html', () => {
  it('carries the pitch and the line under it as the README has them', () => {
    const readme = read('README.md');
    expect(readme).toContain('**Jira tracks work. Clara ships it.**');
    expect(landing).toContain('<h1 id="pitch">Jira tracks work. Clara ships it.</h1>');
    const tagline =
      'Project management for software teams that work with coding agents. The board is a folder of Markdown files in your repository, so there is no server, no database and no account.';
    expect(readme.replace(/\n/g, ' ')).toContain(tagline);
    expect(landing).toContain(tagline);
    const guardrails = 'Guardrails and memory for AI-written code, living in your repo.';
    expect(readme).toContain(guardrails);
    expect(landing).toContain(guardrails);
  });

  it('runs no script and loads nothing from another site', () => {
    expect(landing).not.toMatch(/<script|<iframe|<object|<embed|<form|@import|url\(/i);
    expect(styles).not.toMatch(/@import|url\(|@font-face/i);
    expect(landing).toContain(`content="${POLICY}"`);
    expect(POLICY).toMatch(/^default-src 'none';/);
    expect(POLICY).not.toMatch(/script-src|https?:|\*/);
    // A link out may lead to GitHub; nothing on the page is fetched from anywhere but the site.
    for (const match of landing.matchAll(/\b(?:src|srcset)="([^"]*)"/g)) {
      expect(external(match[1] ?? ''), match[1]).toBe(false);
    }
    for (const match of landing.matchAll(/<link [^>]*href="([^"]*)"/g)) {
      expect(external(match[1] ?? ''), match[1]).toBe(false);
    }
  });

  it('is set for a phone, and in dark as well as light', () => {
    expect(landing).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
    );
    expect(landing).toContain('<meta name="color-scheme" content="light dark">');
    expect(styles).toMatch(/@media \(prefers-color-scheme: dark\)/);
    expect(styles).toMatch(/@media \(max-width: \d+px\)/);
    // Each screenshot of the loop comes in both themes.
    const dark = [
      ...landing.matchAll(/srcset="([^"]*-dark\.png)" media="\(prefers-color-scheme: dark\)"/g),
    ];
    const light = [...landing.matchAll(/<img src="([^"]*-light\.png)"/g)];
    expect(dark.length).toBeGreaterThanOrEqual(4);
    expect(dark.map((match) => match[1]?.replace('-dark', ''))).toEqual(
      light.map((match) => match[1]?.replace('-light', '')),
    );
  });

  it('opens on the trailer, playing muted with its controls, and links the full tour', () => {
    // scripts/film.mjs cuts the trailer and its poster from the tour that scripts/record-demo.mjs films.
    expect(statSync(join(root, 'docs', 'media', 'film.mp4')).size).toBeGreaterThan(0);
    expect(existsSync(join(root, 'docs', 'media', 'film-poster.png'))).toBe(true);
    expect(statSync(join(root, 'docs', 'media', 'demo.mp4')).size).toBeGreaterThan(0);
    const video = landing.match(/<video [^>]*>/)?.[0] ?? '';
    expect(video).toContain('src="../docs/media/film.mp4"');
    expect(video).toContain('poster="../docs/media/film-poster.png"');
    for (const attribute of ['autoplay', 'muted', 'loop', 'playsinline', 'controls']) {
      expect(video).toMatch(new RegExp(`\\s${attribute}[\\s>]`));
    }
    expect(video).toMatch(/aria-describedby="([^"]+)"/);
    const described = video.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(landing).toContain(`id="${described}"`);
    expect(landing).toContain('href="../docs/media/demo.mp4"');
  });

  it("keeps the README's GIF under the 5 MB that GitHub's and npm's image proxy will show", () => {
    const gif = join(root, 'docs', 'media', 'demo.gif');
    expect(readFileSync(gif).subarray(0, 6).toString('latin1')).toBe('GIF89a');
    expect(statSync(gif).size).toBeLessThan(5 * 1024 * 1024);
    expect(read('README.md')).toContain('docs/media/demo.gif');
  });

  it('names the five rules a team of agents works under, each with how the board holds them to it', () => {
    const rules = [
      ...landing.matchAll(/<li class="agent-rule">\s*<h3>([^<]+)<\/h3>\s*<p>[^<]{40,}<\/p>/g),
    ];
    expect(rules.map((rule) => rule[1])).toEqual([
      "Don't overwrite each other's work.",
      'Respect dependencies.',
      "Don't silently violate acceptance criteria.",
      'Produce reviewable changes.',
      'Recover gracefully from failures.',
    ]);
  });

  it('gives every picture words', () => {
    for (const img of landing.matchAll(/<img [^>]*>/g)) {
      expect(img[0]).toMatch(/ alt="[^"]{12,}"/);
    }
  });

  it('names the package on npm, and shows how to run it from npm and from a clone', () => {
    expect(landing).toContain('on npm as <code>clara-ipm</code>');
    expect(landing).toContain('Clara Intelligent Project Management');
    expect(read('README.md').replace(/\n/g, ' ')).toContain('Clara Intelligent Project Management');
    expect(landing).toContain('npx clara-ipm demo');
    expect(landing).toContain('npm install --save-dev clara-ipm');
    expect(landing).toContain('node dist/cli.js demo');
  });

  it('leads, from the repository, to files that are there', () => {
    for (const ref of references(landing)) {
      if (external(ref) || ref.startsWith('#') || ref.startsWith('./')) continue;
      const path = ref.split('#')[0] ?? '';
      expect(existsSync(join(root, 'website', path)), ref).toBe(true);
    }
  });
});

describe('scripts/site.mjs', () => {
  it('turns a link between docs into one between pages, and one out of docs/ into GitHub', () => {
    expect(siteHref('CLI.md', 'STATUS.md', REPOSITORY)).toBe('CLI.html');
    expect(siteHref('QUERY.md#fields', 'CLI.md', REPOSITORY)).toBe('QUERY.html#fields');
    expect(siteHref('../SECURITY.md', 'STATUS.md', REPOSITORY)).toBe(`${REPOSITORY}SECURITY.md`);
    expect(siteHref('../STATUS.md', 'EVIDENCE/M1.md', REPOSITORY)).toBe('../STATUS.html');
    expect(siteHref('../../cli/run.ts', 'EVIDENCE/M1.md', REPOSITORY)).toBe(
      `${REPOSITORY}cli/run.ts`,
    );
    expect(siteHref('screenshots/board-1440-light.png', 'DESIGN.md', REPOSITORY)).toBe(
      'screenshots/board-1440-light.png',
    );
    expect(siteHref('https://example.com/a.md', 'CLI.md', REPOSITORY)).toBe(
      'https://example.com/a.md',
    );
    expect(siteHref('#paths', 'SECURITY-MODEL.md', REPOSITORY)).toBe('#paths');
  });

  it('makes anchors as GitHub does, so links written for GitHub still land', () => {
    expect(slug('Who and what this is about')).toBe('who-and-what-this-is-about');
    expect(slug('`clara demo`')).toBe('clara-demo');
    expect(slug('D-111. The demo, in a browser')).toBe('d-111-the-demo-in-a-browser');
  });

  it('leaves a board written before it in place, and makes the rest anew', () => {
    // The Pages workflow exports the board into board/ first, then builds the site around it.
    const out = tempDir('clara-site-');
    mkdirSync(join(out, 'board'));
    writeFileSync(join(out, 'board', 'index.html'), 'the board');
    mkdirSync(join(out, 'docs'));
    writeFileSync(join(out, 'docs', 'GONE.html'), 'a page from an earlier build');
    const pages: string[] = buildSite({ root, out });
    expect(readFileSync(join(out, 'board', 'index.html'), 'utf8')).toBe('the board');
    expect(pages.some((page) => page.startsWith('board/'))).toBe(false);
    expect(existsSync(join(out, 'docs', 'GONE.html'))).toBe(false);
  });

  describe('the site it builds', () => {
    let out = '';
    let pages: string[] = [];
    beforeAll(() => {
      out = sharedTempDir('clara-site-');
      pages = buildSite({ root, out });
    });
    afterAll(() => removeDir(out));

    it('has the landing page at its root and every doc under docs/', () => {
      expect(pages).toContain('index.html');
      expect(pages).toContain('docs/index.html');
      const docs = files(join(root, 'docs')).filter((path) => path.endsWith('.md'));
      expect(docs.length).toBeGreaterThan(10);
      for (const doc of docs) {
        expect(pages, doc).toContain(`docs/${doc.replace(/\.md$/, '.html')}`);
      }
      expect(existsSync(join(out, 'docs', 'media', 'demo.gif'))).toBe(true);
      expect(existsSync(join(out, 'docs', 'media', 'film.mp4'))).toBe(true);
      expect(existsSync(join(out, 'docs', 'media', 'film-poster.png'))).toBe(true);
      expect(existsSync(join(out, 'docs', 'screenshots', 'board-1440-dark.png'))).toBe(true);
      expect(files(join(out, 'docs')).some((path) => path.endsWith('.md'))).toBe(false);
    });

    it('writes pages with no script, under a policy that allows none', () => {
      for (const page of pages) {
        const html = readFileSync(join(out, page), 'utf8');
        expect(html, page).not.toMatch(/<script|<iframe|<object|<embed|<form/i);
        expect(html, page).toContain(
          `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`,
        );
        expect(html, page).toContain('name="viewport"');
      }
    });

    it('shows a tag written in a doc as text', () => {
      // docs/EVIDENCE/M7.md quotes a badge's SVG as it was written.
      expect(read('docs/EVIDENCE/M7.md')).toContain('<svg');
      const html = readFileSync(join(out, 'docs', 'EVIDENCE', 'M7.html'), 'utf8');
      expect(html).not.toMatch(/<svg/i);
    });

    it('leads every link and picture to a page or a file on the site, or out to the web', () => {
      const broken: string[] = [];
      for (const page of pages) {
        const html = readFileSync(join(out, page), 'utf8');
        const ids = new Set([...html.matchAll(/\bid="([^"]*)"/g)].map((match) => match[1]));
        for (const ref of references(html)) {
          if (external(ref)) continue;
          const [path = '', anchor] = ref.split('#', 2);
          if (path === '') {
            if (anchor !== undefined && !ids.has(anchor)) broken.push(`${page} -> ${ref}`);
            continue;
          }
          const target = posix.normalize(posix.join(posix.dirname(page), path));
          // The board is written beside the site by the Pages workflow, not by this script.
          if (target === 'board' || target.startsWith('board/')) continue;
          const file = path.endsWith('/') ? posix.join(target, 'index.html') : target;
          if (!existsSync(join(out, file))) broken.push(`${page} -> ${ref}`);
        }
      }
      expect(broken).toEqual([]);
    });

    it('rewrites the landing page to the rendered docs', () => {
      const html = readFileSync(join(out, 'index.html'), 'utf8');
      expect(html).not.toContain('../docs/');
      expect(html).not.toMatch(/href="docs\/[^"]*\.md/);
      expect(html).toContain('href="docs/STATUS.html"');
      expect(html).toContain('href="docs/index.html"');
      expect(html).not.toContain('href="docs/"');
      expect(html).toContain('src="docs/media/film.mp4"');
      expect(html).toContain('poster="docs/media/film-poster.png"');
    });

    it('publishes the assets of the landing page, and gives every doc its styles and mark', () => {
      expect(files(join(out, 'assets')).sort()).toEqual(
        files(join(root, 'website', 'assets')).sort(),
      );
      const doc = readFileSync(join(out, 'docs', 'EVIDENCE', 'M7.html'), 'utf8');
      expect(doc).toContain('<link rel="stylesheet" href="../../assets/site.css">');
      expect(doc).toContain('<link rel="icon" href="../../assets/icon.svg" type="image/svg+xml">');
      expect(doc).toContain('href="https://github.com/sherwinvishesh/clara"');
      expect(existsSync(join(out, 'style.css'))).toBe(false);
    });
  });
});
