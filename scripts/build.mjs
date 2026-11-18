// Builds what ships for Node: the bundles (lazy chunks per command), the type declarations
// for the library, and the third-party licence file for bundled code. The web app is built by
// `scripts/build-web.mjs`, which this leaves in dist/web.
//
//   node scripts/build.mjs            full build
//   node scripts/build.mjs --no-types skip declarations (used by the test run)
//   node scripts/build.mjs --analyze  also print what each bundle is made of
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { analyzeMetafile, build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const args = new Set(process.argv.slice(2));
const started = Date.now();

// Everything but the web app, which `scripts/build-web.mjs` builds on its own.
mkdirSync(dist, { recursive: true });
for (const entry of readdirSync(dist)) {
  if (entry !== 'web') rmSync(join(dist, entry), { recursive: true, force: true });
}

/** Entry points that exist today. Later milestones add theirs here. */
const candidates = {
  cli: 'cli/main.ts',
  // The scripted agent of `clara demo`, which the demo starts as a process of its own.
  'demo-agent': 'cli/demo-agent.ts',
  index: 'library/index.ts',
  node: 'library/node.ts',
  server: 'server/index.ts',
  // The hosted board, for Vercel's api/index.mjs and any host that runs a fetch handler.
  hosted: 'server/hosted-entry.ts',
  action: 'action/main.ts',
};
const entryPoints = Object.fromEntries(
  Object.entries(candidates).filter(([, file]) => existsSync(join(root, file))),
);

/**
 * Zod exports every one of its translations as `z.locales` and `z.core.locales`, and esbuild
 * cannot drop a namespace export, so all of them were bundled: 374 KB of the 900 KB chunk
 * that every command loads and compiles. Clara speaks English, which Zod imports on its
 * own, and never reads either namespace, so both are built as English only (D-038).
 */
const onlyEnglishZod = {
  name: 'only-english-zod',
  setup(builder) {
    builder.onResolve({ filter: /^\.\.\/locales\/index\.js$/ }, (args) =>
      /[\\/]zod[\\/]v4[\\/](?:classic|core)[\\/]/.test(args.importer)
        ? { path: 'zod-locales-english', namespace: 'clara' }
        : undefined,
    );
    builder.onLoad({ filter: /^zod-locales-english$/, namespace: 'clara' }, () => ({
      contents: `export { default as en } from ${JSON.stringify(join(root, 'node_modules/zod/v4/locales/en.js'))};`,
      resolveDir: root,
    }));
  },
};

/**
 * What the library is made of: its sources and the locked dependencies. The CLI's board
 * cache is only read by the build that wrote it (D-042), so a change to how a file parses can
 * never be answered from a cache written before it.
 */
function buildDigest() {
  const hash = createHash('sha256');
  const files = readdirSync(join(root, 'library'), { recursive: true })
    .map((file) => String(file).replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.ts'))
    .sort();
  for (const file of files) {
    hash.update(`${file}\0`);
    hash.update(readFileSync(join(root, 'library', file)));
    hash.update('\0');
  }
  hash.update(readFileSync(join(root, 'package-lock.json')));
  return hash.digest('hex').slice(0, 16);
}

/**
 * The MCP SDK picks its JSON Schema checker by runtime through `@modelcontextprotocol/server/_shims`,
 * and on Node that is ajv. Clara never has the SDK check a JSON Schema, so the bundle takes
 * `mcp/shims.ts` instead, which refuses if ever asked (D-076).
 */
const noAjv = {
  name: 'no-ajv',
  setup(builder) {
    builder.onResolve({ filter: /^@modelcontextprotocol\/server\/_shims$/ }, () => ({
      path: join(root, 'mcp/shims.ts'),
    }));
  },
};

const result = await build({
  absWorkingDir: root,
  entryPoints,
  outdir: dist,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  chunkNames: 'chunks/[name]-[hash]',
  minifySyntax: true,
  minifyWhitespace: true,
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
  define: {
    __CLARA_VERSION__: JSON.stringify(pkg.version),
    __CLARA_PACKAGE__: JSON.stringify(pkg.name),
    __CLARA_BUILD__: JSON.stringify(buildDigest()),
  },
  // The browser build of `yaml` is plain ES modules with no Node built-ins, which keeps the
  // library portable and avoids CommonJS wrappers in the bundle.
  alias: { yaml: join(root, 'node_modules/yaml/browser/index.js') },
  plugins: [onlyEnglishZod, noAjv],
});

// A warning here is a bug waiting to ship: esbuild only warns when it drops an import or
// cannot resolve something, and the tests run the sources, so they would not notice.
if (result.warnings.length > 0) {
  console.error(
    `The build produced ${result.warnings.length} warning(s). Fix them; none are allowed.`,
  );
  process.exit(1);
}

// ajv is the largest thing the MCP SDK could bring in, and nothing here needs it.
const unwanted = Object.keys(result.metafile.inputs).filter((input) =>
  /node_modules\/(?:ajv|ajv-formats)\/|ajvProvider/.test(input),
);
if (unwanted.length > 0) {
  console.error(
    `The bundle took in ajv, which Clara never needs (D-076):\n  ${unwanted.join('\n  ')}`,
  );
  process.exit(1);
}

if (existsSync(join(dist, 'cli.js'))) chmodSync(join(dist, 'cli.js'), 0o755);

// Licences of everything that was bundled.
const bundled = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const match = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input);
  if (match?.[1]) bundled.add(match[1]);
}
const sections = [...bundled].sort().map((name) => {
  const dir = join(root, 'node_modules', name);
  const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  const text = file ? readFileSync(join(dir, file), 'utf8').trim() : `Licence: ${meta.license}`;
  return `${name}@${meta.version} (${meta.license})\n${'-'.repeat(60)}\n${text}\n`;
});
writeFileSync(
  join(dist, 'THIRD-PARTY-LICENSES.txt'),
  `Clara bundles the following packages. Each is used under its own licence.\n\n${sections.join('\n')}`,
);
if (args.has('--analyze')) console.log(await analyzeMetafile(result.metafile));

// The JSON Schemas of the file format, published as `clara-ipm/schemas/<name>.schema.json`.
// They come from the bundle just built, so they describe exactly what ships.
const library = await import(pathToFileURL(join(dist, 'index.js')).href);
mkdirSync(join(dist, 'schemas'), { recursive: true });
for (const [name, schema] of Object.entries(library.jsonSchemas())) {
  writeFileSync(
    join(dist, 'schemas', `${name}.schema.json`),
    `${JSON.stringify(schema, null, 2)}\n`,
  );
}

if (!args.has('--no-types')) {
  const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], {
    cwd: root,
    stdio: 'inherit',
  });
}

const outputs = Object.entries(result.metafile.outputs)
  .filter(([file]) => file.endsWith('.js'))
  .map(([file, info]) => `  ${file.padEnd(40)} ${(info.bytes / 1024).toFixed(1)} KB`);
console.log(`built in ${Date.now() - started} ms\n${outputs.join('\n')}`);
