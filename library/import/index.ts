/**
 * Reading other tools' exports for `clara import <source>`: GitHub Issues, Backlog.md,
 * Vibe Kanban, Beads, Jira CSV, Linear CSV and Trello JSON. Each source's file maps its
 * statuses, types and priorities onto Clara's (a table at the top of each says how) and keeps
 * the item's own id, so a person can see where every ticket came from and the operation that
 * creates them can turn parents and dependencies into ticket ids.
 *
 * Nothing here writes. The result is what a dry run reports: the items, every row or file
 * that was skipped and why, and every value that was changed or dropped to make an item
 * valid. Only an input that is not the expected format at all is refused, with a hint that
 * names the file to export. Files arrive as text, so this runs anywhere the library does.
 */
import { fail } from '../errors.js';
import { readBacklogMd } from './backlog-md.js';
import { readBeads } from './beads.js';
import { Collector } from './fields.js';
import { readGithub } from './github.js';
import { readJira } from './jira.js';
import { readLinear } from './linear.js';
import { readTrello } from './trello.js';
import { IMPORT_SOURCES, type ImportRead, type ImportSource } from './types.js';
import { readVibeKanban } from './vibe-kanban.js';

export { CsvTable, parseCsv } from './csv.js';
export { SOURCE_NAMES } from './fields.js';
export type { ImportItem, ImportRead, ImportSkip, ImportSource } from './types.js';
export { IMPORT_SOURCES } from './types.js';

const READERS: Record<ImportSource, (files: Record<string, string>, out: Collector) => void> = {
  github: readGithub,
  'backlog-md': readBacklogMd,
  'vibe-kanban': readVibeKanban,
  beads: readBeads,
  jira: readJira,
  linear: readLinear,
  trello: readTrello,
};

/**
 * Reads one export. `files` maps a path to its text: single-file sources take exactly one
 * file, and Backlog.md takes the files of its folder, keyed by their paths so the folder
 * each is in (tasks, completed, drafts, archive) is known. Throws a ClaraError only when the
 * input is not the source's format at all; a bad row or file is skipped with its reason.
 */
export function readImport(source: ImportSource, files: Record<string, string>): ImportRead {
  if (!Object.hasOwn(READERS, source)) {
    throw fail(
      'INVALID_INPUT',
      `Clara cannot import from "${source}".`,
      `Choose one of: ${IMPORT_SOURCES.join(', ')}.`,
    );
  }
  const out = new Collector(source);
  READERS[source](files, out);
  return out.result();
}
