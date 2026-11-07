// Builds the web app into dist/web with Vite: the page `clara serve` hands a browser. Also
// writes the licences of the packages it bundled, and checks the page against the content
// security policy it is served under (docs/SECURITY-MODEL.md).
//
//   node scripts/build-web.mjs           build
//   node scripts/build-web.mjs --check   build, then hold it to the C2 budgets: the first load
//                                        at most 100 KB gzipped, each lazy chunk at most 60 KB
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'dist', 'web');
const check = process.argv.includes('--check');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const started = Date.now();

export const FIRST_LOAD_KB = 100;
export const LAZY_CHUNK_KB = 60;

/** Every package the bundle took code from, for the licence file. */
const bundled = new Set();
const licences = {
  name: 'clara-licences',
  generateBundle(_options, bundle) {
    for (const output of Object.values(bundle)) {
      const ids = output.moduleIds ?? Object.keys(output.modules ?? {});
      for (const id of ids) {
        const match = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id);
        if (match?.[1]) bundled.add(match[1].replace('\\', '/'));
      }
    }
  },
};

await build({
  root: join(root, 'web'),
  base: './',
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  // The setup commands the settings show name the package as npm knows it (library/version.ts).
  define: { __CLARA_PACKAGE__: JSON.stringify(pkg.name) },
  plugins: [licences],
  build: {
    outDir,
    emptyOutDir: true,
    manifest: true,
    target: 'es2022',
    // The page runs under `script-src 'self'`: no inline polyfill, and nothing inlined as data.
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    reportCompressedSize: false,
    sourcemap: false,
  },
});

const sections = [...bundled].sort().map((name) => {
  const dir = join(root, 'node_modules', name);
  const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  const text = file ? readFileSync(join(dir, file), 'utf8').trim() : `Licence: ${meta.license}`;
  return `${name}@${meta.version} (${meta.license})\n${'-'.repeat(60)}\n${text}\n`;
});
writeFileSync(
  join(outDir, 'THIRD-PARTY-LICENSES.txt'),
  `Clara's web app bundles the following packages. Each is used under its own licence.\n\n${sections.join('\n')}`,
);

const manifest = JSON.parse(readFileSync(join(outDir, '.vite', 'manifest.json'), 'utf8'));
const gzipped = (file) => gzipSync(readFileSync(join(outDir, file)), { level: 9 }).length;
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

/** The files a chunk brings with it: itself, what it imports, and their styles. */
function closure(key, seen = new Set()) {
  const chunk = manifest[key];
  if (chunk === undefined || seen.has(key)) return seen;
  seen.add(key);
  for (const next of chunk.imports ?? []) closure(next, seen);
  return seen;
}
const filesOf = (keys) =>
  new Set([...keys].flatMap((key) => [manifest[key].file, ...(manifest[key].css ?? [])]));

const entry = Object.keys(manifest).find((key) => manifest[key].isEntry);
if (entry === undefined) {
  console.error('The web build has no entry in its manifest.');
  process.exit(1);
}
const first = filesOf(closure(entry));
const firstBytes = [...first].reduce((sum, file) => sum + gzipped(file), 0);
const lazy = Object.keys(manifest)
  .filter((key) => manifest[key].isDynamicEntry)
  .map((key) => {
    const files = [...filesOf(closure(key))].filter((file) => !first.has(file));
    return { name: key, bytes: files.reduce((sum, file) => sum + gzipped(file), 0) };
  });

console.log(
  `web built in ${Date.now() - started} ms\n  first load ${kb(firstBytes)} gzipped (budget ${FIRST_LOAD_KB} KB)`,
);
for (const chunk of lazy) {
  console.log(`  lazy ${chunk.name} ${kb(chunk.bytes)} gzipped (budget ${LAZY_CHUNK_KB} KB)`);
}

if (check) {
  const problems = [];
  if (firstBytes > FIRST_LOAD_KB * 1024) {
    problems.push(
      `The first load is ${kb(firstBytes)} gzipped; the budget is ${FIRST_LOAD_KB} KB.`,
    );
  }
  for (const chunk of lazy) {
    if (chunk.bytes > LAZY_CHUNK_KB * 1024) {
      problems.push(
        `${chunk.name} is ${kb(chunk.bytes)} gzipped; a lazy chunk may be ${LAZY_CHUNK_KB} KB.`,
      );
    }
  }
  // The server checks every input; the page only shows. A library module the page imports for a
  // constant must not bring its schemas along (C2: a third of the first load, at M5).
  if (bundled.has('zod')) {
    problems.push(
      'The page bundles zod: a library module it imports defines schemas. Move what the page needs to a module without them, as library/model/ask-time.ts is.',
    );
  }
  // The server's policy allows no inline script or style; a page that needs one is broken.
  const html = readFileSync(join(outDir, 'index.html'), 'utf8');
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) problems.push('index.html has an inline script.');
  if (/<style[\s>]/i.test(html) || /\sstyle=/i.test(html))
    problems.push('index.html has an inline style.');
  if (/\son[a-z]+=/i.test(html)) problems.push('index.html has an inline event handler.');
  if (problems.length > 0) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log('  within budget, and nothing inline');
}
