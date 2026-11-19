/**
 * Linear's CSV export (Settings, then Import / Export, then "Export CSV"). Its columns are
 * listed at linear.app/docs/exporting-data: ID, Team, Title, Description, Status, Estimate,
 * Priority, Project ID, Project, Creator, Assignee, Labels, Cycle Number, Cycle Name, Cycle
 * Start, Cycle End, Created, Updated, Started, Triaged, Completed, Canceled, Archived,
 * Due Date, Parent issue, and a few more. Linear's own CSV importer
 * (`@linear/import`, `LinearCsvImporter.ts`) reads Priority as "No priority", "Urgent",
 * "High", "Medium" or "Low", and splits Labels on ", ".
 *
 * | Linear                                         | Clara                          |
 * | ---------------------------------------------- | ------------------------------ |
 * | Backlog / Triage                               | backlog                        |
 * | Todo / In Progress / In Review / Done          | todo / in_progress / in_review / done |
 * | Canceled / Duplicate                           | done, labelled cancelled       |
 * | a custom status                                | by its name, else todo         |
 * | Urgent / High / Medium / Low / No priority     | p0 / p1 / p2 / p3 / p2         |
 * | a label Bug / Feature / Improvement ...        | bug / story / story ...        |
 * | Estimate                                       | points                         |
 * | Parent issue                                   | parent                         |
 *
 * Linear has no issue types, so the type comes from the labels, else task. Assignees are
 * display names, kept only when one is a single word Clara accepts as a name.
 */
import { fail } from '../errors.js';
import { CsvTable } from './csv.js';
import {
  type Collector,
  isCancelled,
  onlyFile,
  priorityFromName,
  statusFromName,
  typeFromLabels,
} from './fields.js';

const HINT =
  'In Linear, open Settings, then Import / Export, choose "Export CSV", and import the file it emails you.';

/** Reads Linear's CSV export. A file without "ID" and "Title" columns is refused. */
export function readLinear(files: Record<string, string>, out: Collector): void {
  const table = new CsvTable(onlyFile('linear', files, HINT));
  if (!table.has('ID') || !table.has('Title')) {
    throw fail(
      'INVALID_INPUT',
      'The Linear file is not a Linear CSV export: it has no "ID" and "Title" columns.',
      HINT,
    );
  }
  for (const [index, row] of table.rows.entries()) {
    const id = table.get(row, 'ID');
    if (id === '') {
      out.skip(undefined, `Row ${index + 2} has no ID.`);
      continue;
    }
    const statusName = table.get(row, 'Status');
    const labels = table
      .all(row, 'Labels')
      .flatMap((cell) => cell.split(','))
      .map((label) => label.trim());
    out.add({
      original_id: id,
      title: table.get(row, 'Title'),
      type: typeFromLabels(labels),
      status: statusFromName(statusName) ?? 'todo',
      priority: priorityFromName(table.get(row, 'Priority')),
      points: table.get(row, 'Estimate'),
      assignees: [table.get(row, 'Assignee')],
      labels: [...labels, ...(isCancelled(statusName) ? ['cancelled'] : [])],
      description: table.raw(row, 'Description'),
      parent: table.get(row, 'Parent issue'),
      due: table.get(row, 'Due Date'),
    });
  }
}
