/**
 * `board.import` (D14): another tool's export made into tickets. `library/import` reads the
 * export and maps each item onto a ticket's fields; this operation turns the items into tickets
 * in one transaction, and their parents and dependencies, which name the source's own ids, into
 * ticket ids.
 *
 * It previews by default: nothing is written until `apply` is given, so a person reads what
 * would be made, skipped and changed first. Each ticket carries `<source>:<id>` in `origin`, so
 * importing the same export again, or a newer one, makes only the items not yet on the board,
 * archived tickets included. An imported ticket keeps the status it had, done and in progress
 * included, and is not held to the WIP limits: it records work that already happened.
 */
import { z } from 'zod';
import { addCriteria } from '../format/body.js';
import { IMPORT_SOURCES, type ImportItem, SOURCE_NAMES } from '../import/types.js';
import type { Ticket } from '../model/types.js';
import { unique } from '../model/values.js';
import { findDependencyCycle, findParentCycle } from '../rules/deps.js';
import { textHash } from '../scan/todos.js';
import { defineOperation } from './define.js';
import { rankAtEnd } from './tickets.js';
import type { Transaction } from './tx.js';

/** The most files one import reads: a Backlog.md folder of a large project fits. */
const MAX_FILES = 20_000;
/** The most text one file can hold, 20 MB: a Jira export of a few thousand issues fits. */
const MAX_FILE = 20_000_000;

/** The longest an origin may be, as the ticket schema holds it. */
const ORIGIN_MAX = 300;

/**
 * What stands for an item's id in its origin and in the links between items: its printable
 * characters, or a hash of the id when the origin would be too long to hold it, so a long id is
 * still found again on the next import and its links still resolve.
 */
function importKey(source: string, originalId: string): string {
  const key = originalId.replace(/[^!-~]/g, '_');
  return source.length + 1 + key.length <= ORIGIN_MAX ? key : `~${textHash(originalId)}`;
}

/** The `origin` of an item: printable characters only, at most 300, as the schema holds it. */
export function importOrigin(source: string, originalId: string): string {
  return `${source}:${importKey(source, originalId)}`;
}

const madeOut = z.object({
  original_id: z.string(),
  title: z.string(),
  status: z.string(),
  /** The ticket made, or `null` in a preview. */
  ticket: z.string().nullable(),
});

/** Every ticket an earlier import made, live or archived, by its `origin`. */
function importedBefore(tx: Transaction, source: string): Map<string, string> {
  const made = new Map<string, string>();
  for (const tickets of [tx.archivedTickets(), tx.liveTickets()]) {
    for (const ticket of tickets.values()) {
      if (ticket.origin?.startsWith(`${source}:`)) made.set(ticket.origin, ticket.id);
    }
  }
  return made;
}

function ticketFor(tx: Transaction, id: string, item: ImportItem, origin: string): Ticket {
  const ticket: Ticket = {
    id,
    title: item.title,
    type: item.type,
    status: item.status,
    priority: item.priority,
    labels: unique(item.labels),
    depends_on: [],
    links: { relates: [], duplicates: [] },
    rank: rankAtEnd(tx),
    created: tx.ts,
    updated: tx.ts,
    body: addCriteria(item.description.trim(), item.criteria),
    origin,
  };
  if (item.points !== undefined) ticket.points = item.points;
  if (item.assignee !== undefined) ticket.assignee = item.assignee;
  if (item.due !== undefined) ticket.due = item.due;
  // Work the source had started counts as started now, so cycle time and ageing see it.
  if (item.status === 'in_progress' || item.status === 'in_review' || item.status === 'blocked') {
    ticket.started = tx.ts;
  }
  if (item.status === 'done') ticket.completed = tx.ts;
  return ticket;
}

export const boardImport = defineOperation({
  name: 'board.import',
  title: "Import another tool's tickets",
  description: `Reads an export of ${IMPORT_SOURCES.join(', ')} and shows the tickets it would make, the items it would skip and why, and every value it would change to make an item valid. With \`apply\`, makes them: each keeps its status, and its parent and dependencies become ticket ids. Each ticket carries the source and its id in \`origin\`, so importing again makes only what is new. \`files\` maps each path to its text: one file, or a Backlog.md folder's files by their paths inside it.`,
  input: z.strictObject({
    source: z.enum(IMPORT_SOURCES).describe('The tool the export came from.'),
    files: z
      .record(z.string().min(1).max(1000), z.string().max(MAX_FILE))
      .refine((files) => Object.keys(files).length <= MAX_FILES, {
        message: `At most ${MAX_FILES} files.`,
      })
      .describe(
        "The export's files by their path inside it, with `/` between folders: one file for most tools, a folder's files for Backlog.md.",
      ),
    apply: z
      .boolean()
      .optional()
      .describe('Make the tickets. Without it, nothing is written and the result is a preview.'),
  }),
  output: z.object({
    source: z.enum(IMPORT_SOURCES),
    applied: z.boolean(),
    /** The items made into tickets, or that would be in a preview, in the export's order. */
    created: z.array(madeOut),
    /** The items an earlier import already made, with their tickets. */
    existing: z.array(z.object({ original_id: z.string(), ticket: z.string() })),
    skipped: z.array(z.object({ original_id: z.string().optional(), reason: z.string() })),
    warnings: z.array(z.string()),
  }),
  callers: ['person', 'agent'],
  doors: ['cli', 'sdk'],
  readOnly: false,
  async run(tx, input) {
    // The readers are loaded here, not with the registry, so a command that imports nothing,
    // such as `clara list`, does not load seven importers (D-071's budget).
    const { readImport } = await import('../import/index.js');
    const read = readImport(input.source, input.files);
    const warnings = [...read.warnings];
    const before = importedBefore(tx, input.source);
    const fresh: ImportItem[] = [];
    const existing: { original_id: string; ticket: string }[] = [];
    const seen = new Set<string>();
    for (const item of read.items) {
      const origin = importOrigin(input.source, item.original_id);
      const ticket = before.get(origin);
      if (ticket !== undefined) existing.push({ original_id: item.original_id, ticket });
      else if (seen.has(origin)) {
        warnings.push(`${item.original_id} is in the export twice; only the first was taken.`);
      } else {
        seen.add(origin);
        fresh.push(item);
      }
    }
    const preview = (item: ImportItem) => ({
      original_id: item.original_id,
      title: item.title,
      status: item.status,
      ticket: null,
    });
    const result = {
      source: input.source,
      skipped: read.skipped,
      existing,
      warnings,
    };
    if (input.apply !== true) {
      return { ...result, applied: false, created: fresh.map(preview) };
    }

    // The tickets first, then the links between them: an item can name one later in the export.
    const ids = new Map<string, string>();
    for (const [origin, id] of before) ids.set(origin.slice(input.source.length + 1), id);
    const made: Ticket[] = [];
    for (const item of fresh) {
      const id = await tx.nextTicketId();
      const ticket = ticketFor(tx, id, item, importOrigin(input.source, item.original_id));
      tx.saveTicket(ticket);
      ids.set(importKey(input.source, item.original_id), id);
      made.push(ticket);
    }
    const idOf = (originalId: string) => ids.get(importKey(input.source, originalId));
    fresh.forEach((item, index) => {
      const ticket = { ...(made[index] as Ticket) };
      const parent = item.parent === undefined ? undefined : idOf(item.parent);
      if (parent !== undefined) {
        if (parent === ticket.id || findParentCycle(ticket.id, parent, tx.lookup)) {
          warnings.push(`${item.original_id}: its parent ${item.parent} makes a loop; left out.`);
        } else ticket.parent = parent;
      }
      for (const wanted of item.depends_on) {
        const dependency = idOf(wanted);
        if (dependency === undefined || ticket.depends_on.includes(dependency)) continue;
        const next = [...ticket.depends_on, dependency];
        if (dependency === ticket.id || findDependencyCycle(ticket.id, next, tx.lookup)) {
          warnings.push(`${item.original_id}: waiting on ${wanted} makes a loop; left out.`);
        } else ticket.depends_on = next;
      }
      tx.saveTicket(ticket);
    });

    for (const ticket of made) {
      const data: Record<string, unknown> = {
        title: ticket.title,
        type: ticket.type,
        status: ticket.status,
        priority: ticket.priority,
        origin: ticket.origin,
      };
      if (ticket.assignee !== undefined) data.assignee = ticket.assignee;
      if (ticket.points !== undefined) data.points = ticket.points;
      tx.emit('created', { ticket: ticket.id, data });
    }
    tx.emit('imported', {
      data: {
        source: input.source,
        name: SOURCE_NAMES[input.source],
        created: made.map((ticket) => ticket.id),
        existing: existing.length,
        skipped: read.skipped.length,
      },
    });
    return {
      ...result,
      applied: true,
      created: fresh.map((item, index) => ({
        ...preview(item),
        ticket: (made[index] as Ticket).id,
      })),
    };
  },
});
