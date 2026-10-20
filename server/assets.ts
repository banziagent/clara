/**
 * The built web app, read into memory once when the server starts. A request is answered by
 * looking its path up in that map, so no part of a URL is ever joined onto a folder on disk,
 * and nothing outside the build can be served whatever the request spells.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Asset {
  body: Uint8Array;
  type: string;
  etag: string;
  /** Vite names the files under `assets/` by their content, so they never change. */
  immutable: boolean;
}

/** The files of the web app by the path a browser asks for, such as `/assets/app-3f9c.js`. */
export type Assets = ReadonlyMap<string, Asset>;

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  webmanifest: 'application/manifest+json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8',
};

/** The folder Vite writes its manifest to; the build's record, not part of the app. */
const MANIFEST = '.vite/manifest.json';

/** Whether `dir` holds a built web app, rather than the sources in `web/`. */
export function isWebBuild(dir: string): boolean {
  return existsSync(join(dir, 'index.html')) && existsSync(join(dir, MANIFEST));
}

/**
 * Finds the built web app near `from`: `dist/web` beside the bundled CLI in the package, or
 * in the repository when Clara runs from its sources.
 */
export function findWebBuild(
  from: string = dirname(fileURLToPath(import.meta.url)),
): string | undefined {
  let dir = from;
  for (let level = 0; level < 4; level++) {
    for (const candidate of [join(dir, 'web'), join(dir, 'dist', 'web')]) {
      if (isWebBuild(candidate)) return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

/** Reads every file of the build in `dir`, except the build's own records. */
export function loadAssets(dir: string): Assets {
  const assets = new Map<string, Asset>();
  for (const entry of readdirSync(dir, { recursive: true })) {
    const file = join(dir, String(entry));
    const path = relative(dir, file).split(sep).join('/');
    if (path.startsWith('.vite/') || !statSync(file).isFile()) continue;
    const body = readFileSync(file);
    const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    assets.set(`/${path}`, {
      body,
      type: TYPES[extension] ?? 'application/octet-stream',
      etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`,
      immutable: path.startsWith('assets/'),
    });
  }
  return assets;
}
