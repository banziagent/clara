/**
 * Backlog.md (github.com/MrLesk/Backlog.md): one Markdown file per task, named
 * `<id> - <Title>.md`, with YAML front matter as its own parser reads it
 * (`src/markdown/parser.ts`): `id` (TASK-12, task-12 or a configured prefix such as BACK-686,
 * with `.1` for a subtask), `title`, `status`, `assignee` (a list of "@name"), `labels`,
 * `dependencies`, `priority` (high, medium, low), `type`, `parent_task_id`, `milestone` and
 * `due_date`. The body has "## Description" and "## Acceptance Criteria", whose items are
 * written `- [ ] #1 text` between `<!-- AC:BEGIN -->` and `<!-- AC:END -->`.
 *
 * The import takes the files of the backlog folder, keyed by their paths, and reads a file by
 * the folder it is in:
 *
 * | Folder             | Clara                                                     |
 * | ------------------ | --------------------------------------------------------- |
 * | `tasks/`           | the task, with its status mapped                          |
 * | `completed/`       | done, whatever its status says: Backlog.md moved it there |
 * | `drafts/`          | backlog: a draft is not yet a task anyone should pick up  |
 * | `archive/...`      | skipped: archiving is how Backlog.md deletes a task       |
 * | anything else      | not a task (docs, decisions, config); ignored             |
 *
 * | Backlog.md                          | Clara                       |
 * | ----------------------------------- | --------------------------- |
 * | To Do / In Progress / Done          | todo / in_progress / done   |
 * | a custom status                     | by its name, else todo      |
 * | priority high / medium / low        | p1 / p2 / p3                |
 * | type feature / bug / chore / ...    | story / bug / chore / ...   |
 * | Acceptance Criteria items           | criteria                    |
 * | Description and the other sections  | description                 |
 * | milestone "v1"                      | label "milestone:v1"        |
 */
import { fail, isClaraError } from '../errors.js';
import { preamble, sections } from '../format/body.js';
import { normalizeText, splitDocument } from '../format/frontmatter.js';
import { parseYamlMap } from '../format/yaml.js';
import type { Status } from '../model/types.js';
import {
  asText,
  type Collector,
  criteriaFromText,
  isCancelled,
  priorityFromName,
  statusFromName,
  strings,
  typeFromLabels,
  typeFromName,
} from './fields.js';

type Place = 'tasks' | 'completed' | 'drafts' | 'archive';

/** The folder a file is in, as Backlog.md lays them out, or undefined for a file that is not a task. */
function placeOf(path: string): Place | undefined {
  const parts = path.replace(/\\/g, '/').split('/');
  const file = parts.pop() as string;
  if (!file.toLowerCase().endsWith('.md')) return undefined;
  if (parts.includes('archive')) return 'archive';
  const folder = parts.at(-1);
  return folder === 'tasks' || folder === 'completed' || folder === 'drafts' ? folder : undefined;
}

/** `task-12 - Add sign-in.md` names task-12, titled "Add sign-in". */
function fromFileName(path: string): { id: string; title: string } {
  const file = (path.split(/[\\/]/).pop() as string).replace(/\.md$/i, '');
  const match = /^([A-Za-z][\w]*-\d+(?:\.\d+)*)(?: - (.*))?$/.exec(file);
  return match
    ? { id: match[1] as string, title: (match[2] ?? '').replace(/-/g, ' ') }
    : { id: '', title: '' };
}

/** Backlog.md's own markers, which say where its sections start and end. */
const MARKER = /^[ \t]*<!--\s*(?:SECTION:[A-Z_]+|AC|DOD):(?:BEGIN|END)\s*-->[ \t]*$/gm;

/**
 * The acceptance criteria, and the rest of the body as the description: the Description
 * section first, then the others under their own headings. A heading deeper than `##` stays
 * inside the section it is in.
 */
function readBody(body: string): { description: string; criteria: string[] } {
  const text = body.replace(MARKER, '');
  const parts: { title: string; content: string[] }[] = [{ title: '', content: [preamble(text)] }];
  for (const section of sections(text)) {
    if (section.level <= 2) parts.push({ title: section.title, content: [section.content] });
    else {
      const last = parts.at(-1) as { content: string[] };
      last.content.push(`${'#'.repeat(section.level)} ${section.title}`, section.content);
    }
  }
  const criteria: string[] = [];
  const description: string[] = [];
  for (const part of parts) {
    const content = part.content.filter((line) => line.trim() !== '').join('\n\n');
    const title = part.title.toLowerCase();
    if (title === 'acceptance criteria') criteria.push(...criteriaFromText(content));
    else if (title === '' || title === 'description') description.unshift(content);
    else if (content !== '') description.push(`## ${part.title}\n\n${content}`);
  }
  return {
    description: description.filter((part) => part !== '').join('\n\n'),
    criteria,
  };
}

/** A list in front matter, or the one value written where a list was expected. */
function list(value: unknown): string[] {
  return Array.isArray(value) ? strings(value) : strings([value]);
}

/**
 * Reads the task files of a Backlog.md folder. A folder with no task file at all is the wrong
 * folder, and is refused.
 */
export function readBacklogMd(files: Record<string, string>, out: Collector): void {
  let tasks = 0;
  for (const path of Object.keys(files).sort()) {
    const place = placeOf(path);
    if (place === undefined) continue;
    tasks += 1;
    const named = fromFileName(path);
    const doc = splitDocument(files[path] as string);
    if (doc === undefined) {
      out.skip(named.id || undefined, `${path} has no front matter.`);
      continue;
    }
    let front: Record<string, unknown>;
    try {
      front = parseYamlMap(doc.yaml);
    } catch (error) {
      if (!isClaraError(error)) throw error;
      out.skip(named.id || undefined, `${path}: ${error.message}`);
      continue;
    }
    const id = asText(front.id).trim() || named.id;
    if (place === 'archive') {
      out.skip(id || undefined, 'It is archived in Backlog.md.');
      continue;
    }
    const statusName = asText(front.status);
    const status: Status =
      place === 'completed'
        ? 'done'
        : place === 'drafts'
          ? 'backlog'
          : (statusFromName(statusName) ?? 'todo');
    const labels = list(front.labels);
    const milestone = asText(front.milestone).trim();
    const { description, criteria } = readBody(normalizeText(doc.body));
    out.add({
      original_id: id,
      title: asText(front.title) || named.title,
      type: typeFromName(asText(front.type)) ?? typeFromLabels(labels),
      status,
      priority: priorityFromName(asText(front.priority)),
      assignees: list(front.assignee),
      labels: [
        ...labels,
        ...(milestone ? [`milestone:${milestone}`] : []),
        ...(isCancelled(statusName) ? ['cancelled'] : []),
      ],
      description,
      criteria,
      parent: asText(front.parent_task_id) || asText(front.parent),
      depends_on: list(front.dependencies),
      due: asText(front.due_date),
    });
  }
  if (tasks === 0) {
    throw fail(
      'INVALID_INPUT',
      'No Backlog.md task files were found: none is in a tasks, completed, drafts or archive folder.',
      'Import the backlog folder itself (the one holding tasks/ and completed/), as created by `backlog init`.',
    );
  }
}
