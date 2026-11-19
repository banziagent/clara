/**
 * Vibe Kanban (github.com/BloopAI/vibe-kanban) has no export command; its tasks live in a
 * local SQLite database and are served by its API. This reads the JSON the API answers with
 * when its tasks are listed, saved to a file: the `ApiResponse` wrapper of
 * `shared/types.ts` (`{ success, data: [...] }`), a `{ tasks: [...] }` object, or a bare
 * array. A task is the `Task` of `crates/db/src/models/task.rs`: a UUID `id`, `title`, an
 * optional `description`, and a `status` that serializes as todo, inprogress, inreview,
 * done or cancelled. It has no type, priority, assignee or labels.
 *
 * | Vibe Kanban  | Clara                    |
 * | ------------ | ------------------------ |
 * | todo         | todo                     |
 * | inprogress   | in_progress              |
 * | inreview     | in_review                |
 * | done         | done                     |
 * | cancelled    | done, labelled cancelled |
 * | anything else| todo                     |
 *
 * Every task is a task at p2. Its parent is a workspace (an agent's attempt), not another
 * task, so it is not kept.
 */
import { fail } from '../errors.js';
import type { Status } from '../model/types.js';
import { asText, type Collector, isRecord, onlyFile, parseJson } from './fields.js';

const HINT =
  'Save the JSON Vibe Kanban answers for its task list (GET /api/tasks?project_id=<project>) to a file and import that file.';

const STATUSES = new Map<string, Status>([
  ['todo', 'todo'],
  ['inprogress', 'in_progress'],
  ['inreview', 'in_review'],
  ['done', 'done'],
  ['cancelled', 'done'],
]);

/** The task list inside whichever wrapper the file has, or undefined when it has none. */
function taskList(data: unknown): unknown[] | undefined {
  if (Array.isArray(data)) return data;
  if (!isRecord(data)) return undefined;
  if (Array.isArray(data.tasks)) return data.tasks;
  if (Array.isArray(data.data)) return data.data;
  return undefined;
}

/** Reads a saved Vibe Kanban task list. */
export function readVibeKanban(files: Record<string, string>, out: Collector): void {
  const tasks = taskList(parseJson('vibe-kanban', onlyFile('vibe-kanban', files, HINT), HINT));
  if (tasks === undefined) {
    throw fail(
      'INVALID_INPUT',
      'The Vibe Kanban file is not a list of tasks: it has no array, and no "tasks" or "data" array.',
      HINT,
    );
  }
  for (const [index, task] of tasks.entries()) {
    if (!isRecord(task) || asText(task.id).trim() === '') {
      out.skip(undefined, `Entry ${index + 1} is not a task with an id.`);
      continue;
    }
    const status = asText(task.status)
      .toLowerCase()
      .replace(/[\s_-]/g, '');
    out.add({
      original_id: asText(task.id),
      title: asText(task.title),
      status: STATUSES.get(status) ?? 'todo',
      labels: status === 'cancelled' ? ['cancelled'] : [],
      description: asText(task.description),
    });
  }
}
