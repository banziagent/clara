/**
 * What every source's reader shares: turning another tool's words for a status, a type or a
 * priority into Clara's, and making titles, labels, names, dates and points valid for a
 * ticket. Each reader describes an item as it found it (a {@link Draft}); the
 * {@link Collector} makes it valid, says in a warning what it had to change or drop, and
 * resolves parents and dependencies against the other items of the same import.
 */
import { fail } from '../errors.js';
import {
  assigneeSchema,
  dateSchema,
  labelSchema,
  pointsSchema,
  titleSchema,
} from '../model/schemas.js';
import type { Priority, Status, TicketType } from '../model/types.js';
import { unique } from '../model/values.js';
import type { ImportItem, ImportRead, ImportSkip, ImportSource } from './types.js';

/** The names people know the sources by, for messages. */
export const SOURCE_NAMES: Record<ImportSource, string> = {
  github: 'GitHub Issues',
  'backlog-md': 'Backlog.md',
  'vibe-kanban': 'Vibe Kanban',
  beads: 'Beads',
  jira: 'Jira',
  linear: 'Linear',
  trello: 'Trello',
};

/** The limits the ticket operations hold a new ticket to (`ops/tickets.ts`). */
const TITLE_LIMIT = 200;
const CRITERION_LIMIT = 500;
const CRITERIA_LIMIT = 100;
const DESCRIPTION_LIMIT = 100_000;

// ---------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------

/** A name reduced to lower-case words: "In Progress", "in_progress" and "IN-PROGRESS" agree. */
export function words(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Each phrase a tool uses, in words, for the status Clara has. */
const STATUS_PHRASES: Record<Status, readonly string[]> = {
  backlog: ['backlog', 'icebox', 'ice box', 'someday', 'later', 'triage', 'ideas', 'deferred'],
  todo: [
    'todo',
    'to do',
    'open',
    'new',
    'ready',
    'next',
    'up next',
    'planned',
    'reopened',
    'not started',
    'unstarted',
    'selected for development',
  ],
  in_progress: [
    'in progress',
    'inprogress',
    'doing',
    'started',
    'active',
    'wip',
    'working',
    'in development',
    'in dev',
  ],
  in_review: [
    'in review',
    'inreview',
    'review',
    'code review',
    'reviewing',
    'ready for review',
    'needs review',
    'awaiting review',
    'qa',
    'in qa',
    'testing',
    'in testing',
  ],
  blocked: ['blocked', 'on hold', 'waiting', 'paused', 'impeded'],
  done: [
    'done',
    'closed',
    'complete',
    'completed',
    'resolved',
    'fixed',
    'finished',
    'shipped',
    'released',
    'deployed',
    'merged',
  ],
};

/** Statuses that end an item without its work being done. Clara has only done for them. */
const CANCELLED_PHRASES = [
  'cancelled',
  'canceled',
  'won t do',
  'wont do',
  'won t fix',
  'wont fix',
  'wontfix',
  'duplicate',
  'not planned',
  'rejected',
  'abandoned',
  'obsolete',
  'declined',
];

/** Every phrase with its status, longest first, so "ready for review" is not read as "ready". */
const STATUS_TABLE: readonly (readonly [string, Status])[] = [
  ...Object.entries(STATUS_PHRASES).flatMap(([status, phrases]) =>
    phrases.map((phrase) => [phrase, status as Status] as const),
  ),
  ...CANCELLED_PHRASES.map((phrase) => [phrase, 'done'] as const),
].sort((a, b) => b[0].length - a[0].length);

/** True when `phrase` appears in `text` as whole words. Both are already {@link words}. */
function hasPhrase(text: string, phrase: string): boolean {
  return ` ${text} `.includes(` ${phrase} `);
}

/**
 * Clara's status for a tool's name for one: a column, a workflow state, a list. A name that
 * is exactly a known phrase wins; otherwise the longest known phrase inside it ("Done ✅",
 * "Sprint 4 - In Progress"). Undefined when nothing matches, so each source picks its own
 * default.
 */
export function statusFromName(name: string): Status | undefined {
  const text = words(name);
  if (text === '') return undefined;
  const exact = STATUS_TABLE.find(([phrase]) => phrase === text);
  if (exact) return exact[1];
  return STATUS_TABLE.find(([phrase]) => hasPhrase(text, phrase))?.[1];
}

/** True for a status that ends an item without doing it: cancelled, won't do, duplicate. */
export function isCancelled(name: string): boolean {
  const text = words(name);
  return text !== '' && CANCELLED_PHRASES.some((phrase) => hasPhrase(text, phrase));
}

const TYPE_PHRASES: Record<TicketType, readonly string[]> = {
  epic: ['epic'],
  story: [
    'story',
    'user story',
    'feature',
    'new feature',
    'feature request',
    'enhancement',
    'improvement',
  ],
  task: ['task', 'sub task', 'subtask'],
  bug: ['bug', 'defect', 'regression', 'incident'],
  chore: ['chore', 'maintenance', 'housekeeping', 'tech debt', 'technical debt'],
  spike: ['spike', 'research', 'investigation'],
};

/** Clara's type for a tool's name for one ("Bug", "Sub-task", "enhancement"), when it knows it. */
export function typeFromName(name: string): TicketType | undefined {
  const text = words(name);
  for (const [type, phrases] of Object.entries(TYPE_PHRASES)) {
    if (phrases.includes(text)) return type as TicketType;
  }
  return undefined;
}

/**
 * The type a list of labels names: the first that is a type by itself ("bug") or with a
 * prefix ("type: bug", "kind/feature").
 */
export function typeFromLabels(labels: readonly string[]): TicketType | undefined {
  for (const label of labels) {
    const type = typeFromName(label.replace(/^\s*(?:issue\s+type|type|kind)\s*[:/=_-]\s*/i, ''));
    if (type) return type;
  }
  return undefined;
}

const PRIORITY_PHRASES: Record<Priority, readonly string[]> = {
  p0: ['p0', 'urgent', 'highest', 'critical', 'blocker', 'emergency'],
  p1: ['p1', 'high', 'major', 'important'],
  p2: ['p2', 'medium', 'normal', 'moderate', 'default'],
  p3: ['p3', 'p4', 'p5', 'low', 'lowest', 'minor', 'trivial'],
};

/** Clara's priority for a tool's name for one ("Highest", "Urgent", "minor"), when it knows it. */
export function priorityFromName(name: string): Priority | undefined {
  const text = words(name);
  for (const [priority, phrases] of Object.entries(PRIORITY_PHRASES)) {
    if (phrases.includes(text)) return priority as Priority;
  }
  return undefined;
}

/**
 * The priority a list of labels names. Only a label that is plainly about priority counts,
 * "P1" or "priority: high", since a label "high" alone could mean anything.
 */
export function priorityFromLabels(labels: readonly string[]): Priority | undefined {
  for (const label of labels) {
    const prefixed = /^\s*(?:priority|prio|pri)\s*[:/=_-]?\s*(.+)$/i.exec(label);
    const name = prefixed ? (prefixed[1] as string) : /^\s*p[0-5]\s*$/i.test(label) ? label : '';
    const priority = priorityFromName(name);
    if (priority) return priority;
  }
  return undefined;
}

/**
 * The status a list of labels sets on an item that is still open: "status: in review", or
 * the plain labels "blocked" and "in progress" that boards built on labels use.
 */
export function statusFromLabels(labels: readonly string[]): Status | undefined {
  for (const label of labels) {
    const prefixed = /^\s*(?:status|state)\s*[:/=_-]\s*(.+)$/i.exec(label);
    if (prefixed) {
      const status = statusFromName(prefixed[1] as string);
      if (status) return status;
    }
    const text = words(label);
    if (text === 'blocked') return 'blocked';
    if (text === 'in progress') return 'in_progress';
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function ymd(year: string, month: string, day: string): string | undefined {
  const index = MONTHS.indexOf(month.slice(0, 3).toLowerCase());
  if (index === -1) return undefined;
  const full = year.length === 2 ? `20${year}` : year;
  const date = `${full}-${String(index + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
  return dateSchema.safeParse(date).success ? date : undefined;
}

/**
 * A day as `YYYY-MM-DD`, from the ways exports write one: ISO dates and timestamps (the day
 * as written, not moved to another zone), Jira's "15/Dec/24 12:00 AM", and the
 * "Jan 18 2024" or "January 18, 2024" that JavaScript and spreadsheets print. Undefined for
 * anything else, including a day the calendar does not have. A date such as 03/04/2024 is
 * refused rather than guessed, since it is the 3rd of April or the 4th of March by country.
 */
export function toDate(text: string): string | undefined {
  const value = text.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(value);
  if (iso) return dateSchema.safeParse(iso[1]).success ? iso[1] : undefined;
  const dayFirst = /^(\d{1,2})[/ -]([A-Za-z]{3,9})[/ -](\d{4}|\d{2})\b/.exec(value);
  if (dayFirst) return ymd(dayFirst[3] as string, dayFirst[2] as string, dayFirst[1] as string);
  const monthFirst = /\b([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})\b/.exec(value);
  if (monthFirst) {
    return ymd(monthFirst[3] as string, monthFirst[1] as string, monthFirst[2] as string);
  }
  return undefined;
}

/** Characters a single line of a ticket cannot hold, and runs of space. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
const NOT_ONE_LINE = /[\s\u0000-\u001f\u007f\u0085\u2028\u2029]+/gu;

/** The text on one line: every line break, tab and control character a single space, trimmed. */
export function oneLine(text: string): string {
  return text.replace(NOT_ONE_LINE, ' ').trim();
}

/** At most `limit` characters, counting characters as the schemas do, ending in "…" when cut. */
function cut(text: string, limit: number): string {
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  return `${chars
    .slice(0, limit - 1)
    .join('')
    .trimEnd()}…`;
}

/** Characters a label cannot hold. */
const NOT_LABEL = /[^\p{L}\p{N} ._/+#:-]+/gu;

/**
 * A label as Clara accepts one, or undefined when nothing of it can be kept: characters a
 * label cannot hold become a dash, space runs one space, the ends start with a letter or
 * digit, at most 49 characters.
 */
export function toLabel(text: string): string | undefined {
  const label = Array.from(
    oneLine(text)
      .replace(NOT_LABEL, '-')
      .replace(/ {2,}/g, ' ')
      .replace(/-{2,}/g, '-')
      .replace(/^[^\p{L}\p{N}]+/u, '')
      .replace(/[\s-]+$/u, ''),
  )
    .slice(0, 49)
    .join('')
    .trimEnd();
  return labelSchema.safeParse(label).success ? label : undefined;
}

/** A name as an assignee: the name itself, without the "@" mentions put in front. */
export function toAssignee(text: string): string | undefined {
  const name = text.trim().replace(/^@/, '');
  return assigneeSchema.safeParse(name).success ? name : undefined;
}

/**
 * The criteria a block of text lists, one per line: bullets, numbers, checkboxes and
 * Backlog.md's "#1" numbering are taken off. Blank lines and headings are left out.
 */
export function criteriaFromText(text: string): string[] {
  return text
    .split(/\r\n?|\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
        .replace(/^\[[ xX]\]\s*/, '')
        .replace(/^#\d+\s+/, '')
        .trim(),
    )
    .filter((line) => line !== '' && !line.startsWith('#') && line !== '-');
}

/** A string from a value an export holds as a string or a number; empty for anything else. */
export function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The strings of a list, skipping what is not one. Empty for anything that is not a list. */
export function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(asText).filter((item) => item.trim() !== '');
}

// ---------------------------------------------------------------------------------------
// Reading whole inputs
// ---------------------------------------------------------------------------------------

/** The one file a single-file source reads. */
export function onlyFile(
  source: ImportSource,
  files: Record<string, string>,
  hint: string,
): string {
  const texts = Object.values(files);
  if (texts.length !== 1) {
    throw fail(
      'INVALID_INPUT',
      `A ${SOURCE_NAMES[source]} import reads one file, and ${texts.length} were given.`,
      hint,
    );
  }
  return (texts[0] as string).replace(/^\uFEFF/, '');
}

/** The text as JSON, or a refusal that names the source and says what to export. */
export function parseJson(source: ImportSource, text: string, hint: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw fail(
      'INVALID_INPUT',
      `The ${SOURCE_NAMES[source]} file is not JSON: ${(error as Error).message}`,
      hint,
    );
  }
}

// ---------------------------------------------------------------------------------------
// Collecting items
// ---------------------------------------------------------------------------------------

/** An item as a reader found it, before it is made valid. */
export interface Draft {
  original_id: string;
  title: string;
  type?: TicketType | undefined;
  status: Status;
  priority?: Priority | undefined;
  /** A number, or the text of one ("3", "2.5"). */
  points?: number | string | undefined;
  /** Everyone the source assigns, best first. Clara keeps the first it can. */
  assignees?: readonly string[];
  labels?: readonly string[];
  description?: string;
  criteria?: readonly string[];
  parent?: string | undefined;
  depends_on?: readonly string[];
  /** Any of the forms {@link toDate} reads. */
  due?: string | undefined;
}

/**
 * Gathers one import: the items made valid, what was skipped, and a warning for everything
 * changed or dropped on the way. A warning starts with the item's original id.
 */
export class Collector {
  readonly source: ImportSource;
  readonly #items: ImportItem[] = [];
  readonly #skipped: ImportSkip[] = [];
  readonly #warnings: string[] = [];
  /** Ids already taken, in lower case: Backlog.md and Jira ids are matched without case. */
  readonly #ids = new Set<string>();

  constructor(source: ImportSource) {
    this.source = source;
  }

  skip(original_id: string | undefined, reason: string): void {
    const id = original_id?.trim();
    this.#skipped.push(id ? { original_id: id, reason } : { reason });
  }

  warn(original_id: string, message: string): void {
    this.#warnings.push(`${original_id}: ${message}`);
  }

  /** Makes the draft valid and keeps it, or skips it when it has no id or no title. */
  add(draft: Draft): void {
    const id = oneLine(draft.original_id);
    if (id === '') {
      this.skip(undefined, 'It has no id.');
      return;
    }
    if (this.#ids.has(id.toLowerCase())) {
      this.skip(id, 'Another item has the same id; the first one is kept.');
      return;
    }
    const title = this.#title(id, draft.title);
    if (title === undefined) {
      this.skip(id, 'It has no title.');
      return;
    }
    this.#ids.add(id.toLowerCase());
    const { description, criteria } = this.#body(id, draft);
    const item: ImportItem = {
      original_id: id,
      title,
      type: draft.type ?? 'task',
      status: draft.status,
      priority: draft.priority ?? 'p2',
      labels: this.#labels(id, draft.labels ?? []),
      description,
      criteria,
      depends_on: unique((draft.depends_on ?? []).map(oneLine).filter((ref) => ref !== '')),
    };
    const points = this.#points(id, draft.points);
    if (points !== undefined) item.points = points;
    const assignee = this.#assignee(id, draft.assignees ?? []);
    if (assignee !== undefined) item.assignee = assignee;
    const parent = oneLine(draft.parent ?? '');
    if (parent !== '') item.parent = parent;
    const due = draft.due?.trim() ?? '';
    if (due !== '') {
      const day = toDate(due);
      if (day) item.due = day;
      else this.warn(id, `the due date "${due}" is not a date Clara can read, so it was left out.`);
    }
    this.#items.push(item);
  }

  /**
   * Everything gathered. Parents and dependencies are kept only when they name an item of
   * the same import, since a ticket can only point at a ticket that will exist; the rest are
   * dropped with a warning.
   */
  result(): ImportRead {
    const byId = new Map(this.#items.map((item) => [item.original_id.toLowerCase(), item]));
    const find = (ref: string) => byId.get(ref.toLowerCase())?.original_id;
    for (const item of this.#items) {
      const self = item.original_id;
      if (item.parent !== undefined) {
        const parent = find(item.parent);
        if (parent === undefined || parent === self) {
          this.warn(self, `its parent ${item.parent} is not in this import, so it was left out.`);
          delete item.parent;
        } else {
          item.parent = parent;
        }
      }
      const depends: string[] = [];
      for (const ref of item.depends_on) {
        const found = find(ref);
        if (found !== undefined && found !== self) depends.push(found);
        else
          this.warn(self, `it waits on ${ref}, which is not in this import, so that was left out.`);
      }
      item.depends_on = unique(depends);
    }
    return {
      source: this.source,
      items: this.#items,
      skipped: this.#skipped,
      warnings: this.#warnings,
    };
  }

  #title(id: string, raw: string): string | undefined {
    const line = oneLine(raw);
    if (line === '') return undefined;
    // One line, trimmed and cut, is a title the schema accepts; the check holds the two equal.
    const title = titleSchema.parse(cut(line, TITLE_LIMIT));
    if (title !== line) this.warn(id, `the title was cut to ${TITLE_LIMIT} characters.`);
    return title;
  }

  #labels(id: string, raw: readonly string[]): string[] {
    const labels: string[] = [];
    for (const name of raw) {
      const shown = oneLine(name);
      if (shown === '') continue;
      const label = toLabel(name);
      if (label === undefined) {
        this.warn(id, `the label "${shown}" has nothing Clara can keep, so it was left out.`);
        continue;
      }
      if (label !== shown) this.warn(id, `the label "${shown}" was written as "${label}".`);
      labels.push(label);
    }
    return unique(labels);
  }

  #assignee(id: string, raw: readonly string[]): string | undefined {
    let kept: string | undefined;
    for (const name of raw) {
      const shown = oneLine(name);
      if (shown === '') continue;
      const assignee = toAssignee(shown);
      if (assignee === undefined) {
        this.warn(
          id,
          `the assignee "${shown}" is not a name Clara accepts (one word, such as sherwin), so it was left out.`,
        );
      } else if (kept === undefined) {
        kept = assignee;
      } else if (assignee !== kept) {
        this.warn(id, `a ticket has one assignee, so ${kept} was kept and ${assignee} left out.`);
      }
    }
    return kept;
  }

  #points(id: string, raw: number | string | undefined): number | undefined {
    if (raw === undefined || (typeof raw === 'string' && raw.trim() === '')) return undefined;
    const value = typeof raw === 'number' ? raw : Number(raw.trim());
    if (pointsSchema.safeParse(value).success) return value;
    this.warn(id, `the estimate "${raw}" is not 0 to 1000 points, so it was left out.`);
    return undefined;
  }

  #body(id: string, draft: Draft): { description: string; criteria: string[] } {
    const criteria: string[] = [];
    for (const raw of draft.criteria ?? []) {
      const line = oneLine(raw);
      if (line === '') continue;
      const criterion = cut(line, CRITERION_LIMIT);
      if (criterion !== line) {
        this.warn(id, `an acceptance criterion was cut to ${CRITERION_LIMIT} characters.`);
      }
      criteria.push(criterion);
    }
    let description = (draft.description ?? '').replace(/\r\n?/g, '\n').trim();
    const extra = criteria.splice(CRITERIA_LIMIT);
    if (extra.length > 0) {
      this.warn(
        id,
        `a ticket holds ${CRITERIA_LIMIT} acceptance criteria, so the other ${extra.length} were added to the description.`,
      );
      const list = extra.map((criterion) => `- [ ] ${criterion}`).join('\n');
      description = `${description}\n\nMore acceptance criteria:\n\n${list}`.trim();
    }
    const kept = cut(description, DESCRIPTION_LIMIT);
    if (kept !== description) {
      this.warn(id, `the description was cut to ${DESCRIPTION_LIMIT} characters.`);
    }
    return { description: kept, criteria };
  }
}
