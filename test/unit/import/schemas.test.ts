import { describe, expect, it } from 'vitest';
import {
  IMPORT_SOURCES,
  type ImportItem,
  type ImportSource,
  readImport,
  SOURCE_NAMES,
} from '../../../library/import/index.js';
import {
  assigneeSchema,
  dateSchema,
  labelSchema,
  pointsSchema,
  titleSchema,
} from '../../../library/model/schemas.js';
import { PRIORITIES, STATUSES, TICKET_TYPES } from '../../../library/model/types.js';
import { readFixture, refusal } from './read.js';

/** The limits `ops/tickets.ts` holds a new ticket's criteria and description to. */
function problems(item: ImportItem): string[] {
  const found: string[] = [];
  const check = (field: string, ok: boolean) => {
    if (!ok) found.push(field);
  };
  check('original_id', item.original_id.trim() === item.original_id && item.original_id !== '');
  check('title', titleSchema.safeParse(item.title).success);
  check('type', (TICKET_TYPES as readonly string[]).includes(item.type));
  check('status', (STATUSES as readonly string[]).includes(item.status));
  check('priority', (PRIORITIES as readonly string[]).includes(item.priority));
  check('points', item.points === undefined || pointsSchema.safeParse(item.points).success);
  check('assignee', item.assignee === undefined || assigneeSchema.safeParse(item.assignee).success);
  check(
    'labels',
    item.labels.every((label) => labelSchema.safeParse(label).success),
  );
  check('labels unique', new Set(item.labels).size === item.labels.length);
  check('due', item.due === undefined || dateSchema.safeParse(item.due).success);
  check('description', item.description.length <= 100_000);
  check(
    'criteria',
    item.criteria.length <= 100 &&
      item.criteria.every((line) => line.trim() === line && line !== '' && line.length <= 500),
  );
  check('parent', item.parent === undefined || item.parent !== item.original_id);
  return found;
}

describe('every imported item passes the ticket schemas', () => {
  it.each(IMPORT_SOURCES)('%s', (source: ImportSource) => {
    const read = readFixture(source);
    expect(read.source).toBe(source);
    expect(read.items.length).toBeGreaterThan(0);
    expect(read.skipped.length).toBeGreaterThan(0);
    const ids = new Set(read.items.map((item) => item.original_id));
    expect(ids.size).toBe(read.items.length);
    for (const item of read.items) {
      expect({ id: item.original_id, problems: problems(item) }).toEqual({
        id: item.original_id,
        problems: [],
      });
      if (item.parent !== undefined) expect(ids.has(item.parent)).toBe(true);
      for (const ref of item.depends_on) expect(ids.has(ref)).toBe(true);
    }
    for (const warning of read.warnings) {
      expect([...ids, ...read.skipped.map((skip) => skip.original_id)]).toContain(
        warning.slice(0, warning.indexOf(': ')),
      );
    }
  });
});

describe('readImport', () => {
  it('names every source', () => {
    expect(Object.keys(SOURCE_NAMES).sort()).toEqual([...IMPORT_SOURCES].sort());
  });

  it('refuses a source it does not know, and names the ones it does', () => {
    const error = refusal('asana' as ImportSource, {});
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toBe('Clara cannot import from "asana".');
    expect(error.hint).toBe(
      'Choose one of: github, backlog-md, vibe-kanban, beads, jira, linear, trello.',
    );
    expect(refusal('toString' as ImportSource, {}).message).toBe(
      'Clara cannot import from "toString".',
    );
  });

  it('reads the same input the same way twice', () => {
    expect(readFixture('jira')).toEqual(readFixture('jira'));
    expect(readImport('linear', { 'a.csv': 'ID,Title\n' }).items).toEqual([]);
  });
});
