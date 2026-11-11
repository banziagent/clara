/**
 * Playbooks and decisions (D10, D-119): short Markdown notes in `.clara/playbooks` and
 * `.clara/docs/decisions`. Agents propose them; they stay drafts until a person accepts
 * them, and only accepted ones reach an agent's context pack. A note a person writes by hand,
 * with no front matter, is accepted as it stands.
 */
import { z } from 'zod';
import { closest, fail, isClaraError } from '../errors.js';
import { noteDir, notePath } from '../format/paths.js';
import { parseNote, serializeNote } from '../format/records.js';
import { slugify } from '../model/ids.js';
import { labelSchema, pathPatternSchema, slugSchema, titleSchema } from '../model/schemas.js';
import type { Note, NoteKind } from '../model/types.js';
import { NOTE_KINDS, NOTE_STATUSES } from '../model/types.js';
import { idIn } from './common.js';
import { defineOperation } from './define.js';
import type { Transaction } from './tx.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
const PEOPLE = ['person'] as const;
const EVERY_DOOR = ['cli', 'mcp', 'rest', 'sdk'] as const;
const NO_MCP = ['cli', 'rest', 'sdk'] as const;

/** The longest note Clara writes: a playbook is a page or two, not a manual. */
export const NOTE_LIMIT = 20_000;

const kindIn = z.enum(NOTE_KINDS);

/** A note as lists give it: everything but the text. */
export const noteSummaryOut = z.object({
  kind: kindIn,
  name: z.string(),
  /** Where it is, inside `.clara`. */
  path: z.string(),
  title: z.string(),
  status: z.enum(NOTE_STATUSES),
  labels: z.array(z.string()),
  tickets: z.array(z.string()),
  files: z.array(z.string()),
  proposed_by: z.string().optional(),
  created: z.string().optional(),
  accepted: z.string().optional(),
  accepted_by: z.string().optional(),
});
export type NoteSummary = z.output<typeof noteSummaryOut>;

export const noteOut = noteSummaryOut.extend({ body: z.string() });
export type NoteOut = z.output<typeof noteOut>;

export function summaryOf(note: Note): NoteSummary {
  const { body: _body, extra: _extra, ...rest } = note;
  return { ...rest, path: notePath(note.kind, note.name) };
}

function noteOutOf(note: Note): NoteOut {
  return { ...summaryOf(note), body: note.body };
}

/** The notes of one kind, or both, sorted by name. A file that cannot be read is skipped with a warning. */
export async function readNotes(tx: Transaction, kind?: NoteKind): Promise<Note[]> {
  const notes: Note[] = [];
  for (const each of kind === undefined ? NOTE_KINDS : [kind]) {
    const dir = noteDir(each);
    for (const entry of await tx.storage.list(dir)) {
      const name = nameOf(entry.path, dir);
      if (name === undefined) continue;
      const file = await tx.storage.read(entry.path);
      if (file === null) continue;
      try {
        notes.push(parseNote(file.content, each, name));
      } catch (error) {
        if (!isClaraError(error)) throw error;
        tx.warn(`${entry.path} cannot be read, so it is left out: ${error.message}`);
      }
    }
  }
  return notes.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

/** `playbooks/send-email.md` to `send-email`; anything deeper, or not Markdown, is not a note. */
function nameOf(path: string, dir: string): string | undefined {
  if (!path.startsWith(`${dir}/`) || !path.endsWith('.md')) return undefined;
  const name = path.slice(dir.length + 1, -'.md'.length);
  return slugSchema.safeParse(name).success ? name : undefined;
}

async function readNote(
  tx: Transaction,
  kind: NoteKind,
  name: string,
): Promise<{ note: Note; tag: string }> {
  const path = notePath(kind, name);
  const file = await tx.storage.read(path);
  if (file === null) {
    const others = (await readNotes(tx, kind)).map((note) => note.name);
    const near = closest(name, others);
    const list = `\`clara docs list\` lists every ${kind}.`;
    throw fail(
      'NOT_FOUND',
      `There is no ${kind} called ${name}.`,
      near ? `Did you mean ${near}? ${list}` : list,
      { kind, name },
    );
  }
  return { note: parseNote(file.content, kind, name), tag: file.tag };
}

const nameIn = slugSchema;

export const knowledgeList = defineOperation({
  name: 'knowledge.list',
  title: 'List playbooks and decisions',
  description:
    'The playbooks in `.clara/playbooks` and the decisions in `.clara/docs/decisions`, drafts that wait for a person first, then by kind and name. Only accepted notes reach an agent’s context pack.',
  input: z.strictObject({
    kind: kindIn.optional(),
    status: z.enum(NOTE_STATUSES).optional(),
  }),
  output: z.object({ notes: z.array(noteSummaryOut) }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx, input) {
    const notes = (await readNotes(tx, input.kind))
      .filter((note) => input.status === undefined || note.status === input.status)
      .sort((a, b) => (a.status === b.status ? 0 : a.status === 'draft' ? -1 : 1));
    return { notes: notes.map(summaryOf) };
  },
});

export const knowledgeGet = defineOperation({
  name: 'knowledge.get',
  title: 'Read a playbook or decision',
  description:
    'One note with its text, whether it is accepted or still a draft, and what it is about: tickets, labels and paths.',
  input: z.strictObject({ kind: kindIn, name: nameIn }),
  output: z.object({ note: noteOut }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx, input) {
    const { note } = await readNote(tx, input.kind, input.name);
    return { note: noteOutOf(note) };
  },
});

/** A free name for a new note: the one given, or one made from the title with a number added when it is taken. */
async function freeName(
  tx: Transaction,
  kind: NoteKind,
  title: string,
  given: string | undefined,
): Promise<string> {
  const taken = async (name: string) => (await tx.storage.read(notePath(kind, name))) !== null;
  if (given !== undefined) {
    if (await taken(given)) {
      throw fail(
        'ALREADY_EXISTS',
        `There is already a ${kind} called ${given}.`,
        'Choose another name, or leave the name out and Clara makes one from the title.',
        { kind, name: given },
      );
    }
    return given;
  }
  const base = slugify(title, 64) || kind;
  if (!(await taken(base))) return base;
  for (let n = 2; ; n += 1) {
    const name = `${base.slice(0, 64 - String(n).length - 1)}-${n}`;
    if (!(await taken(name))) return name;
  }
}

export const knowledgePropose = defineOperation({
  name: 'knowledge.propose',
  title: 'Propose a playbook or decision',
  description:
    'Writes a draft note for a person to accept: a playbook, how to do something in this project that you had to work out, or a decision, a choice made and why. Keep it short and specific. Name the tickets, labels and paths it is about, so it reaches the agents that need it once a person accepts it.',
  input: z.strictObject({
    kind: kindIn,
    title: titleSchema,
    body: z
      .string()
      .trim()
      .min(1, 'must not be empty')
      .max(NOTE_LIMIT, `must be at most ${NOTE_LIMIT} characters`),
    name: nameIn.optional(),
    labels: z.array(labelSchema).max(20).default([]),
    tickets: z.array(idIn).max(50).default([]),
    files: z.array(pathPatternSchema).max(50).default([]),
  }),
  output: z.object({ note: noteSummaryOut }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx, input) {
    const name = await freeName(tx, input.kind, input.title, input.name);
    const note: Note = {
      kind: input.kind,
      name,
      title: input.title,
      status: 'draft',
      labels: [...new Set(input.labels)],
      tickets: [...new Set(input.tickets.map((id) => tx.anyTicket(id).id))],
      files: [...new Set(input.files)],
      proposed_by: tx.actor,
      created: tx.ts,
      body: input.body,
    };
    tx.writeFile(notePath(note.kind, name), serializeNote(note), null);
    tx.emit('knowledge_proposed', { data: { kind: note.kind, name, title: note.title } });
    return { note: summaryOf(note) };
  },
});

export const knowledgeAccept = defineOperation({
  name: 'knowledge.accept',
  title: 'Accept a playbook or decision',
  description:
    'Accepts a draft note, so it reaches the context packs of the agents it bears on. Accepting a note already accepted changes nothing.',
  input: z.strictObject({ kind: kindIn, name: nameIn }),
  output: z.object({ note: noteSummaryOut, changed: z.boolean() }),
  callers: PEOPLE,
  doors: NO_MCP,
  readOnly: false,
  async run(tx, input) {
    const { note, tag } = await readNote(tx, input.kind, input.name);
    if (note.status === 'accepted') return { note: summaryOf(note), changed: false };
    const accepted: Note = { ...note, status: 'accepted', accepted: tx.ts, accepted_by: tx.actor };
    tx.writeFile(notePath(note.kind, note.name), serializeNote(accepted), tag);
    tx.emit('knowledge_accepted', {
      data: { kind: note.kind, name: note.name, title: note.title },
    });
    return { note: summaryOf(accepted), changed: true };
  },
});

export const knowledgeReject = defineOperation({
  name: 'knowledge.reject',
  title: 'Reject a draft playbook or decision',
  description:
    'Removes a draft note a person does not want, with the reason in the log. Git history keeps its text. An accepted note is not rejected: edit or delete its file instead.',
  input: z.strictObject({
    kind: kindIn,
    name: nameIn,
    reason: z
      .string()
      .trim()
      .min(1, 'must not be empty')
      .max(2000, 'must be at most 2000 characters')
      .optional(),
  }),
  output: z.object({ note: noteSummaryOut }),
  callers: PEOPLE,
  doors: NO_MCP,
  readOnly: false,
  async run(tx, input) {
    const { note, tag } = await readNote(tx, input.kind, input.name);
    const path = notePath(note.kind, note.name);
    if (note.status !== 'draft') {
      throw fail(
        'NOTE_STATUS',
        `The ${note.kind} ${note.name} is accepted, not a draft.`,
        `Edit or delete \`.clara/${path}\` to change it; git keeps what it said.`,
        { kind: note.kind, name: note.name },
      );
    }
    tx.writeFile(path, null, tag);
    tx.emit('knowledge_rejected', {
      data: {
        kind: note.kind,
        name: note.name,
        title: note.title,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      },
    });
    return { note: summaryOf(note) };
  },
});
