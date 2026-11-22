/**
 * What `clara import` reads out of another tool's export, before any ticket exists. The
 * shapes live apart from `index.ts` so each source's reader can use them without importing
 * the module that imports it.
 */
import type { Priority, Status, TicketType } from '../model/types.js';

export const IMPORT_SOURCES = [
  'github',
  'backlog-md',
  'vibe-kanban',
  'beads',
  'jira',
  'linear',
  'trello',
] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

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

/**
 * One item of another tool, mapped onto a ticket's fields. Every value already passes the
 * ticket schemas: what could not be made valid was dropped, and a warning says so.
 */
export interface ImportItem {
  /** The item's id in the source ('PROJ-12', '34' for GitHub issue #34, a Trello card id, 'task-7'). */
  original_id: string;
  title: string;
  type: TicketType;
  status: Status;
  priority: Priority;
  points?: number;
  assignee?: string;
  labels: string[];
  /** Markdown. */
  description: string;
  /** Acceptance criteria, from the source's checklists or acceptance criteria where it has them. */
  criteria: string[];
  /** The original_id of the parent or epic, when it is in the same import. */
  parent?: string;
  /** The original_ids this item waits on, each in the same import. */
  depends_on: string[];
  /** `YYYY-MM-DD`. */
  due?: string;
}

/** A row, card or file that could not become an item, and why. */
export interface ImportSkip {
  original_id?: string;
  reason: string;
}

export interface ImportRead {
  source: ImportSource;
  items: ImportItem[];
  skipped: ImportSkip[];
  /** What was changed or dropped to make an item valid, one sentence each, naming the item. */
  warnings: string[];
}
