// Writes the generated reference docs and the Claude Code plugin's files, or with --check
// fails when one is out of date.
//
//   node scripts/docs.mjs                 write them
//   node scripts/docs.mjs --check         the docs gate: change nothing, fail on a difference
//   node scripts/docs.mjs --root <dir>    the same, for the docs/ folder under another root
//
// Each is built from the sources the commands themselves use, through tsx, so a reference
// can never describe a command, flag or error that does not exist, and the plugin can never
// carry its own copy of the working agreement or name a tool the server does not have.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const args = process.argv.slice(2);
const at = args.indexOf('--root');
const root =
  at === -1 ? resolve(dirname(fileURLToPath(import.meta.url)), '..') : resolve(args[at + 1] ?? '.');
const check = args.includes('--check');

const { cliReference } = await tsImport('../cli/reference.ts', import.meta.url);
const { mcpReference } = await tsImport('../mcp/reference.ts', import.meta.url);
const { pluginFiles, PLUGIN_DIR } = await tsImport('../mcp/channels.ts', import.meta.url);
const { restReference } = await tsImport('../server/reference.ts', import.meta.url);
const { vercelConfig } = await tsImport('../server/vercel.ts', import.meta.url);

// The facts the plugin takes from package.json and the query guide it carries come from this
// repository, whatever --root says, as the references do.
const source = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
const queries = readFileSync(join(source, 'docs/QUERY.md'), 'utf8');

/** @type {[file: string, text: string][]} */
const docs = [
  ['docs/CLI.md', cliReference()],
  ['docs/MCP.md', mcpReference()],
  ['docs/REST.md', restReference()],
  ['vercel.json', vercelConfig()],
  ...pluginFiles(
    {
      name: pkg.name,
      version: pkg.version,
      description: pkg.description,
      author: pkg.author,
      license: pkg.license,
      homepage: pkg.homepage,
      repository: pkg.repository.url,
      keywords: pkg.keywords,
    },
    queries,
  ).map((file) => [file.path, file.content]),
];

/** Every file under a folder, by its path from the root with forward slashes. */
function filesUnder(folder) {
  let entries;
  try {
    entries = readdirSync(join(root, folder), { withFileTypes: true, recursive: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split('\\').join('/'));
}

// Every skill is generated, so a file there that is not, such as one left from a skill that
// was renamed, is a skill nobody maintains.
const generated = new Set(docs.map(([file]) => file));
const stray = filesUnder(`${PLUGIN_DIR}/skills`).filter((file) => !generated.has(file));

const stale = [];
for (const [file, text] of docs) {
  const path = join(root, file);
  let current = '';
  try {
    current = readFileSync(path, 'utf8');
  } catch {
    // A missing file is stale.
  }
  if (current === text) continue;
  stale.push(file);
  if (!check) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
}

if (stray.length > 0) {
  console.error(`Not generated, so remove: ${stray.join(', ')}.`);
}
if (check && stale.length > 0) {
  console.error(`Out of date: ${stale.join(', ')}. Run \`npm run docs\` and commit the result.`);
}
if (stray.length > 0 || (check && stale.length > 0)) process.exit(1);
console.log(
  check
    ? `${docs.length} generated files are current.`
    : stale.length === 0
      ? 'Nothing to do.'
      : `Wrote ${stale.join(', ')}.`,
);
