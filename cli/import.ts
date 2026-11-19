/**
 * `clara import <source> <path>` (D14): another tool's export read from disk and handed to
 * `board.import`. A file is read as it is; a folder (Backlog.md's) is read file by file, keyed by
 * the path inside it. Symbolic links are not followed, so an export cannot pull in a file from
 * elsewhere on the machine. Without --apply it only shows what it would do.
 */
import { lstat, readdir, readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fail } from '../library/errors.js';
import { IMPORT_SOURCES, SOURCE_NAMES } from '../library/import/index.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { plural } from './print.js';
import type { Context } from './run.js';

/** Folders an export does not keep its items in, skipped when reading a folder. */
const SKIPPED = new Set(['.git', 'node_modules']);
/** The most files read from a folder; the operation holds the same limit. */
const MAX_FILES = 20_000;

interface Made {
  original_id: string;
  title: string;
  status: string;
  ticket: string | null;
}

interface Imported {
  source: (typeof IMPORT_SOURCES)[number];
  applied: boolean;
  created: Made[];
  existing: { original_id: string; ticket: string }[];
  skipped: { original_id?: string; reason: string }[];
  warnings: string[];
}

async function readExport(path: string): Promise<Record<string, string>> {
  const stat = await lstat(path).catch(() => undefined);
  if (stat === undefined) {
    throw fail('NOT_FOUND', `There is no file or folder ${path}.`, 'Give the path of the export.');
  }
  if (stat.isSymbolicLink()) {
    throw fail(
      'INVALID_INPUT',
      `${path} is a symbolic link, which Clara does not follow.`,
      'Give the path of the file or folder it points to.',
    );
  }
  if (stat.isFile()) return { [basename(path)]: await readFile(path, 'utf8') };
  const files: Record<string, string> = {};
  let count = 0;
  const walk = async (dir: string, prefix: string): Promise<void> => {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const key = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory() && !SKIPPED.has(entry.name)) await walk(join(dir, entry.name), key);
      else if (entry.isFile()) {
        if (++count > MAX_FILES) {
          throw fail(
            'INVALID_INPUT',
            `${path} holds more than ${MAX_FILES} files.`,
            'Give the folder of the export itself, such as the backlog folder.',
          );
        }
        files[key] = await readFile(join(dir, entry.name), 'utf8');
      }
    }
  };
  await walk(path, '');
  return files;
}

export async function importBoard(context: Context, input: Record<string, unknown>) {
  const source = String(input.source);
  if (!(IMPORT_SOURCES as readonly string[]).includes(source)) {
    throw fail(
      'INVALID_INPUT',
      `Clara cannot import from "${source}".`,
      `Choose one of: ${IMPORT_SOURCES.join(', ')}.`,
    );
  }
  const path = resolve(context.io.cwd, String(input.path));
  const files = await readExport(path);
  const op = findOperation('board.import') as AnyOperation;
  const result = (await context.call<Imported>(op, { source, files, apply: input.apply === true }))
    .value;
  if (context.globals.json) {
    context.json(result);
    return 0;
  }

  const p = context.printer.paint;
  const name = SOURCE_NAMES[result.source];
  const lines: string[] = [];
  const count = plural(result.created.length, 'ticket');
  if (result.created.length === 0) lines.push(`Nothing new to import from ${name}.`);
  else {
    lines.push(
      result.applied ? `Imported ${count} from ${name}:` : `Would import ${count} from ${name}:`,
    );
    for (const item of result.created) {
      const made = item.ticket === null ? '' : `${p.bold(item.ticket)} `;
      lines.push(`  ${made}${item.title} ${p.dim(`(${item.original_id}, ${item.status})`)}`);
    }
  }
  if (result.existing.length > 0) {
    lines.push(
      '',
      `Already on the board from an earlier import: ${result.existing
        .map((item) => `${item.original_id} as ${item.ticket}`)
        .join(', ')}.`,
    );
  }
  if (result.skipped.length > 0) {
    lines.push('', `Skipped ${result.skipped.length}:`);
    for (const skip of result.skipped) {
      lines.push(
        `  ${skip.original_id === undefined ? '' : `${skip.original_id}: `}${skip.reason}`,
      );
    }
  }
  if (result.warnings.length > 0) {
    lines.push('', 'Changed to fit:');
    for (const warning of result.warnings) lines.push(`  ${warning}`);
  }
  if (!result.applied && result.created.length > 0) {
    lines.push('', 'Nothing was written. Run it again with --apply to make these tickets.');
  }
  context.out(lines);
  return 0;
}
