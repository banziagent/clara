/**
 * Beads (github.com/steveyegge/beads): `.beads/issues.jsonl`, one issue as JSON per line.
 * The fields are the JSON names of `Issue` in `internal/types/types.go`: `id` (bd-a1b2, with
 * `.1` for a child), `title`, `description`, `design`, `acceptance_criteria`, `notes`,
 * `status`, `priority` (0 to 4, 0 the most urgent), `issue_type`, `assignee`, `labels` (a
 * list of strings), `due_at`, and `dependencies`: objects with `issue_id` (this issue),
 * `depends_on_id` and a `type`.
 *
 * | Beads                                    | Clara                               |
 * | ---------------------------------------- | ----------------------------------- |
 * | open / in_progress / blocked / closed    | todo / in_progress / blocked / done |
 * | deferred                                 | backlog                             |
 * | hooked / pinned                          | in_progress / todo                  |
 * | tombstone                                | skipped: Beads deleted it           |
 * | priority 0 / 1 / 2 / 3 / 4               | p0 / p1 / p2 / p3 / p3              |
 * | bug / feature / task / epic / chore      | bug / story / task / epic / chore   |
 * | spike / story                            | spike / story                       |
 * | message / event, or `ephemeral`          | skipped: not work                   |
 * | any other type                           | task                                |
 * | dependency "blocks", "conditional-blocks"| depends_on                          |
 * | dependency "parent-child"                | parent (depends_on_id is the parent)|
 * | acceptance_criteria, one per line        | criteria                            |
 * | description, design, notes               | description, with Design and Notes  |
 *
 * Other dependency kinds (related, discovered-from, ...) say how issues relate, not what
 * waits on what, so they are not kept.
 */
import { fail } from '../errors.js';
import type { Priority, Status, TicketType } from '../model/types.js';
import { asText, type Collector, criteriaFromText, isRecord, onlyFile, strings } from './fields.js';

const HINT =
  'Import the .beads/issues.jsonl file; `bd export -o issues.jsonl` writes one if it is not there.';

const STATUSES = new Map<string, Status>([
  ['open', 'todo'],
  ['in_progress', 'in_progress'],
  ['blocked', 'blocked'],
  ['deferred', 'backlog'],
  ['closed', 'done'],
  ['hooked', 'in_progress'],
  ['pinned', 'todo'],
]);

const TYPES = new Map<string, TicketType>([
  ['bug', 'bug'],
  ['feature', 'story'],
  ['story', 'story'],
  ['task', 'task'],
  ['epic', 'epic'],
  ['chore', 'chore'],
  ['spike', 'spike'],
]);

/** Kinds of issue Beads keeps for agents to talk, not work to do. */
const NOT_WORK = new Set(['message', 'event']);

const PRIORITIES: readonly Priority[] = ['p0', 'p1', 'p2', 'p3', 'p3'];

/** Dependency kinds that mean the issue waits on the other one. */
const WAITS = new Set(['blocks', 'conditional-blocks']);

/** Reads `.beads/issues.jsonl`. A line that is not JSON is skipped; a file with no JSON at all is refused. */
export function readBeads(files: Record<string, string>, out: Collector): void {
  const lines = onlyFile('beads', files, HINT).split(/\r?\n/);
  let read = 0;
  let broken = 0;
  for (const [index, line] of lines.entries()) {
    if (line.trim() === '') continue;
    let issue: unknown;
    try {
      issue = JSON.parse(line);
    } catch {
      broken += 1;
      out.skip(undefined, `Line ${index + 1} is not JSON.`);
      continue;
    }
    read += 1;
    if (!isRecord(issue)) {
      out.skip(undefined, `Line ${index + 1} is not an issue.`);
      continue;
    }
    readIssue(issue, index + 1, out);
  }
  if (read === 0 && broken > 0) {
    throw fail('INVALID_INPUT', 'The Beads file is not JSON Lines: no line of it is JSON.', HINT);
  }
}

function readIssue(issue: Record<string, unknown>, line: number, out: Collector): void {
  const id = asText(issue.id).trim();
  if (id === '') {
    out.skip(undefined, `Line ${line} has no id.`);
    return;
  }
  const status = asText(issue.status);
  if (status === 'tombstone') {
    out.skip(id, 'It was deleted in Beads.');
    return;
  }
  const kind = asText(issue.issue_type);
  if (NOT_WORK.has(kind)) {
    out.skip(id, `It is a Beads ${kind}, not work to do.`);
    return;
  }
  if (issue.ephemeral === true) {
    out.skip(id, 'It is ephemeral in Beads: scratch work that is never meant to be kept.');
    return;
  }
  const priority = typeof issue.priority === 'number' ? PRIORITIES[issue.priority] : undefined;
  const dependencies = Array.isArray(issue.dependencies) ? issue.dependencies.filter(isRecord) : [];
  // Only links from this issue: an export may also list the ones that point at it.
  const own = dependencies.filter((dep) => [id, ''].includes(asText(dep.issue_id)));
  const parent = own.find((dep) => dep.type === 'parent-child');
  const description = [
    asText(issue.description).trim(),
    section('Design', asText(issue.design)),
    section('Notes', asText(issue.notes)),
  ];
  out.add({
    original_id: id,
    title: asText(issue.title),
    type: TYPES.get(kind),
    status: STATUSES.get(status) ?? 'todo',
    priority,
    assignees: [asText(issue.assignee)],
    labels: strings(issue.labels),
    description: description.filter((part) => part !== '').join('\n\n'),
    criteria: criteriaFromText(asText(issue.acceptance_criteria)),
    parent: parent ? asText(parent.depends_on_id) : undefined,
    depends_on: own
      .filter((dep) => WAITS.has(asText(dep.type)))
      .map((dep) => asText(dep.depends_on_id)),
    due: asText(issue.due_at),
  });
}

function section(title: string, text: string): string {
  return text.trim() === '' ? '' : `## ${title}\n\n${text.trim()}`;
}
