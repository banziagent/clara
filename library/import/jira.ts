/**
 * Jira's CSV export (Filters, then Export, then "Export CSV (all fields)"). Its columns are
 * the issue navigator's field names: "Summary", "Issue key", "Issue id", "Issue Type",
 * "Status", "Status Category", "Priority", "Resolution", "Assignee", "Description",
 * "Due date", "Parent" (the parent's issue id), "Custom field (Epic Link)", and the story
 * points under "Custom field (Story Points)" or, in team-managed projects,
 * "Custom field (Story point estimate)" (the column Linear's own Jira importer reads). A field
 * with several values repeats its column: one "Labels" column per label. Dates are written as
 * the site's format has them, by default "15/Dec/24 12:00 AM".
 *
 * | Jira                                          | Clara                    |
 * | --------------------------------------------- | ------------------------ |
 * | Status by name: To Do, In Progress, In Review | todo, in_progress, ...   |
 * | an unknown status, by its Status Category     | todo / in_progress / done|
 * | Resolution Won't Do, Duplicate, ...           | label cancelled          |
 * | Epic / Story / Task / Sub-task / Bug          | epic / story / task / task / bug |
 * | New Feature / Improvement / Spike / Chore     | story / story / spike / chore |
 * | Highest or Blocker / High / Medium / Low      | p0 / p1 / p2 / p3        |
 * | Parent or Epic Link                           | parent                   |
 *
 * The description is Jira's wiki markup; headings (`h2.`) and code blocks (`{code}`) are
 * turned into Markdown, and the rest is kept as written. Assignees are display names, which
 * are only kept when they are one word Clara accepts as a name.
 */
import { fail } from '../errors.js';
import type { Status } from '../model/types.js';
import { CsvTable } from './csv.js';
import {
  type Collector,
  isCancelled,
  onlyFile,
  priorityFromName,
  statusFromName,
  typeFromName,
} from './fields.js';

const HINT =
  'In Jira, open the issues in a filter, choose Export, then "Export CSV (all fields)", and import that file.';

const CATEGORIES = new Map<string, Status>([
  ['to do', 'todo'],
  ['in progress', 'in_progress'],
  ['done', 'done'],
]);

/** Jira's wiki markup for headings and code, as Markdown. */
function markdown(text: string): string {
  return text
    .replace(/^h([1-6])\.\s+/gm, (_all, level: string) => `${'#'.repeat(Number(level))} `)
    .replace(/\{(?:code|noformat)(?::[^}]*)?\}/g, '```');
}

/** Reads Jira's CSV export. A file without "Summary" and "Issue key" columns is refused. */
export function readJira(files: Record<string, string>, out: Collector): void {
  const table = new CsvTable(onlyFile('jira', files, HINT));
  if (!table.has('Summary') || !table.has('Issue key')) {
    throw fail(
      'INVALID_INPUT',
      'The Jira file is not a Jira CSV export: it has no "Summary" and "Issue key" columns.',
      HINT,
    );
  }
  // The Parent column holds the parent's issue id, a number; an epic link holds its key.
  const keyById = new Map<string, string>();
  for (const row of table.rows) {
    const id = table.get(row, 'Issue id');
    if (id !== '') keyById.set(id, table.get(row, 'Issue key'));
  }
  for (const [index, row] of table.rows.entries()) {
    const key = table.get(row, 'Issue key');
    if (key === '') {
      out.skip(undefined, `Row ${index + 2} has no issue key.`);
      continue;
    }
    const statusName = table.get(row, 'Status');
    const category = CATEGORIES.get(table.get(row, 'Status Category').toLowerCase());
    const parent = table.get(row, 'Parent key', 'Parent', 'Parent id', 'Custom field (Epic Link)');
    out.add({
      original_id: key,
      title: table.get(row, 'Summary'),
      type: typeFromName(table.get(row, 'Issue Type')),
      status: statusFromName(statusName) ?? category ?? 'todo',
      priority: priorityFromName(table.get(row, 'Priority')),
      points: table.get(
        row,
        'Custom field (Story Points)',
        'Custom field (Story point estimate)',
        'Story Points',
        'Story point estimate',
      ),
      assignees: [table.get(row, 'Assignee')],
      labels: [
        ...table.all(row, 'Labels'),
        ...(isCancelled(table.get(row, 'Resolution')) || isCancelled(statusName)
          ? ['cancelled']
          : []),
      ],
      description: markdown(table.raw(row, 'Description')),
      parent: keyById.get(parent) ?? parent,
      due: table.get(row, 'Due date', 'Due'),
    });
  }
}
