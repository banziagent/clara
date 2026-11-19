/** Reads the import fixtures under `test/fixtures/import` and catches the errors a read throws. */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ClaraError } from '../../../library/errors.js';
import { type ImportRead, type ImportSource, readImport } from '../../../library/import/index.js';
import { fixture, fixturePath } from '../../helpers/fixtures.js';

/** The fixture of each single-file source; Backlog.md is a folder. */
const FILES: Record<Exclude<ImportSource, 'backlog-md'>, string> = {
  github: 'github/issues.json',
  'vibe-kanban': 'vibe-kanban/tasks.json',
  beads: 'beads/issues.jsonl',
  jira: 'jira/issues.csv',
  linear: 'linear/issues.csv',
  trello: 'trello/board.json',
};

/** Every file under a fixture folder, keyed by its path inside it with forward slashes. */
function folder(relative: string): Record<string, string> {
  const root = fixturePath(relative);
  const files: Record<string, string> = {};
  const walk = (dir: string, prefix: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const key = prefix === '' ? name : `${prefix}/${name}`;
      if (statSync(path).isDirectory()) walk(path, key);
      else files[key] = fixture(`${relative}/${key}`);
    }
  };
  walk(root, '');
  return files;
}

/** The files a source's fixture gives `readImport`. */
export function fixtureFiles(source: ImportSource): Record<string, string> {
  if (source === 'backlog-md') return folder('import/backlog-md');
  const path = FILES[source];
  return { [path]: fixture(`import/${path}`) };
}

/** The source's fixture, read. */
export function readFixture(source: ImportSource): ImportRead {
  return readImport(source, fixtureFiles(source));
}

/** The ClaraError a read throws; fails the test when it does not throw one. */
export function refusal(source: ImportSource, files: Record<string, string>): ClaraError {
  try {
    readImport(source, files);
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error(`expected the ${source} import to be refused`);
}
