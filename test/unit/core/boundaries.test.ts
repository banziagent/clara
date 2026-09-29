import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * C4.3 and C4.10: the library is one portable core with a few Node-only edges. The portable
 * build (`tsconfig.portable.json`) proves the core compiles without Node types; this scan
 * proves the imports themselves stay inside their lanes, so a stray `node:fs` or an import
 * from the CLI fails here with the file named, not later in a browser.
 */

const ROOT = join(import.meta.dirname, '..', '..', '..');
const LIBRARY = join(ROOT, 'library');

/** Third-party packages the library may use. Anything else is a new dependency to argue for. */
const PACKAGES = new Set(['zod', 'yaml']);

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

function slashed(path: string): string {
  return path.split(sep).join('/');
}

/** The Node-only paths: whatever the portable build leaves out of `library/`. */
function nodeOnlyPaths(): string[] {
  const text = readFileSync(join(ROOT, 'tsconfig.portable.json'), 'utf8');
  const json = JSON.parse(text.replace(/^\s*\/\/.*$/gm, '')) as { exclude: string[] };
  return json.exclude.filter((path) => path.startsWith('library/'));
}

function isNodeOnly(file: string, nodeOnly: readonly string[]): boolean {
  return nodeOnly.some((path) => file === path || file.startsWith(`${path}/`));
}

interface Import {
  file: string;
  specifier: string;
}

const STATIC = /^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/gm;
const BARE = /^\s*import\s*['"]([^'"]+)['"]/gm;
const DYNAMIC = /\bimport\s*\(\s*([^)]*)\)/g;

function importsOf(file: string, text: string): { imports: Import[]; computed: string[] } {
  const imports: Import[] = [];
  const computed: string[] = [];
  for (const pattern of [STATIC, BARE]) {
    for (const match of text.matchAll(pattern))
      imports.push({ file, specifier: match[1] as string });
  }
  for (const match of text.matchAll(DYNAMIC)) {
    const argument = (match[1] as string).trim();
    const literal = /^['"]([^'"]+)['"]$/.exec(argument);
    if (literal) imports.push({ file, specifier: literal[1] as string });
    else computed.push(`${file}: import(${argument})`);
  }
  return { imports, computed };
}

const nodeOnly = nodeOnlyPaths();
const scanned = filesUnder(LIBRARY).map((path) => {
  const file = slashed(relative(ROOT, path));
  return { file, ...importsOf(file, readFileSync(path, 'utf8')) };
});
const imports = scanned.flatMap((entry) => entry.imports);

describe('import boundaries', () => {
  it('finds the library and its imports', () => {
    expect(scanned.length).toBeGreaterThan(20);
    expect(imports.length).toBeGreaterThan(100);
    expect(nodeOnly).toContain('library/storage/fs.ts');
  });

  it('keeps Node built-ins in the Node-only modules', () => {
    const misplaced = imports
      .filter(({ specifier }) => specifier.startsWith('node:'))
      .filter(({ file }) => !isNodeOnly(file, nodeOnly))
      .map(({ file, specifier }) => `${file} imports ${specifier}`);
    expect(misplaced).toEqual([]);
  });

  it('names Node built-ins with the node: prefix', () => {
    const builtins = ['fs', 'path', 'os', 'crypto', 'child_process', 'url', 'util', 'events'];
    const bare = imports
      .filter(({ specifier }) => builtins.includes(specifier.split('/')[0] as string))
      .map(({ file, specifier }) => `${file} imports ${specifier}`);
    expect(bare).toEqual([]);
  });

  it('never imports the CLI, the servers or the web app (C4.10)', () => {
    const outward = imports
      .filter(({ specifier }) => specifier.startsWith('.'))
      .filter(({ file, specifier }) => {
        const target = slashed(join(file, '..', specifier));
        return !target.startsWith('library/');
      })
      .map(({ file, specifier }) => `${file} imports ${specifier}`);
    expect(outward).toEqual([]);
  });

  it('uses only the packages it declares', () => {
    const unknown = imports
      .filter(({ specifier }) => !specifier.startsWith('.') && !specifier.startsWith('node:'))
      .filter(({ specifier }) => !PACKAGES.has(specifier))
      .map(({ file, specifier }) => `${file} imports ${specifier}`);
    expect(unknown).toEqual([]);
  });

  it('imports with literal paths only, so the bundle is what the scan saw', () => {
    expect(scanned.flatMap((entry) => entry.computed)).toEqual([]);
  });

  it('imports local files by their .js name, as Node ESM requires', () => {
    const missing = imports
      .filter(({ specifier }) => specifier.startsWith('.') && !specifier.endsWith('.js'))
      .map(({ file, specifier }) => `${file} imports ${specifier}`);
    expect(missing).toEqual([]);
  });
});

describe('the scan itself', () => {
  it('sees static, re-exported, side-effect and dynamic imports', () => {
    const text = [
      "import { readFile } from 'node:fs/promises';",
      "import type { Ticket } from '../model/types.js';",
      "export { z } from 'zod';",
      "import 'node:process';",
      "const lazy = await import('./lazy.js');",
      'const sneaky = await import(name);',
    ].join('\n');
    const { imports: found, computed } = importsOf('library/x.ts', text);
    expect(found.map((entry) => entry.specifier).sort()).toEqual([
      '../model/types.js',
      './lazy.js',
      'node:fs/promises',
      'node:process',
      'zod',
    ]);
    expect(computed).toEqual(['library/x.ts: import(name)']);
  });

  it('treats a folder exclusion as covering the files inside it', () => {
    expect(isNodeOnly('library/git/run.ts', ['library/git'])).toBe(true);
    expect(isNodeOnly('library/gitish.ts', ['library/git'])).toBe(false);
  });
});
