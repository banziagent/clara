// Builds everything that ships: the Node bundles (lazy chunks per command), the type
// declarations for the library, and the third-party licence file for bundled code.
//
//   node scripts/build.mjs            full build
//   node scripts/build.mjs --no-types skip declarations (used by the test run)
import { execFileSync } from 'node:child_process';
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
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const args = new Set(process.argv.slice(2));
const started = Date.now();

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

/** Entry points that exist today. Later milestones add theirs here. */
const candidates = {
  cli: 'cli/main.ts',
  index: 'library/index.ts',
  mcp: 'mcp/stdio.ts',
  server: 'server/index.ts',
  action: 'action/main.ts',
};
const entryPoints = Object.fromEntries(
  Object.entries(candidates).filter(([, file]) => existsSync(join(root, file))),
);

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
  },
  // The browser build of `yaml` is plain ES modules with no Node built-ins, which keeps the
  // library portable and avoids CommonJS wrappers in the bundle.
  alias: { yaml: join(root, 'node_modules/yaml/browser/index.js') },
});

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
writeFileSync(join(dist, 'meta.json'), JSON.stringify(result.metafile));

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
