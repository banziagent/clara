// Writes the generated reference docs, or with --check fails when one is out of date.
//
//   node scripts/docs.mjs                 write them
//   node scripts/docs.mjs --check         the docs gate: change nothing, fail on a difference
//   node scripts/docs.mjs --root <dir>    the same, for the docs/ folder under another root
//
// Each is built from the sources the commands themselves use, through tsx, so a reference
// can never describe a command, flag or error that does not exist.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const args = process.argv.slice(2);
const at = args.indexOf('--root');
const root =
  at === -1 ? resolve(dirname(fileURLToPath(import.meta.url)), '..') : resolve(args[at + 1] ?? '.');
const check = args.includes('--check');

const { cliReference } = await tsImport('../cli/reference.ts', import.meta.url);
const { mcpReference } = await tsImport('../mcp/reference.ts', import.meta.url);

/** @type {[file: string, text: string][]} */
const docs = [
  ['docs/CLI.md', cliReference()],
  ['docs/MCP.md', mcpReference()],
];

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
  if (!check) writeFileSync(path, text);
}

if (check && stale.length > 0) {
  console.error(`Out of date: ${stale.join(', ')}. Run \`npm run docs\` and commit the result.`);
  process.exit(1);
}
console.log(
  check
    ? `${docs.length} generated doc(s) are current.`
    : stale.length === 0
      ? 'Nothing to do.'
      : `Wrote ${stale.join(', ')}.`,
);
