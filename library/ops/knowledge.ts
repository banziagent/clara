/**
 * Playbooks and decisions (D10, D-119): short Markdown notes in `.clara/playbooks` and
 * `.clara/docs/decisions`. Agents propose them; they stay drafts until a person accepts
 * them, and only accepted ones reach an agent's context pack. A note a person writes by hand,
 * with no front matter, is accepted as it stands.
 *
 * Beside the decisions, `.clara/docs` holds pages people write by hand (D1): the conventions,
 * which every context pack carries, and specs, retros and the like. They are read here as they
 * are; nothing proposes or accepts them.
 */
import { z } from 'zod';
import { closest, fail, isClaraError } from '../errors.js';
import { splitDocument } from '../format/frontmatter.js';
import { CONVENTIONS_PAGE, DOCS_DIR, noteDir, notePath, pagePath } from '../format/paths.js';
import { parseNote, plainTitle, serializeNote } from '../format/records.js';
import { SLUG, slugify } from '../model/ids.js';
import { labelSchema, pathPatternSchema, slugSchema, titleSchema } from '../model/schemas.js';
import type { Note, NoteKind } from '../model/types.js';
import { NOTE_KINDS, NOTE_STATUSES } from '../model/types.js';
import { idIn } from './common.js';
import { defineOperation } from './define.js';
import type { Transaction } from './tx.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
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

/** `playbooks/send-email.md` to `send-email`; anything deeper, or not Markdown, is not a note or page. */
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
  const slug = slugify(title, 64) || kind;
  // A title such as "Con" makes a name Windows keeps for a device, which no note may have.
  const base = SLUG.test(slug) ? slug : `${slug}-${kind}`;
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
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  async run(tx, input) {
    tx.refuseInRun('accept notes that reach every agent');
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
  callers: PEOPLE_AND_AGENTS,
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

/** A page in `.clara/docs` as lists give it. */
export const pageSummaryOut = z.object({
  name: z.string(),
  /** Where it is, inside `.clara`. */
  path: z.string(),
  title: z.string(),
  /** True for the conventions, which every agent's context pack carries, cut to fit. */
  in_context: z.boolean(),
});
export type PageSummary = z.output<typeof pageSummaryOut>;

export const pageOut = pageSummaryOut.extend({ body: z.string() });
export type PageOut = z.output<typeof pageOut>;

/** A page's text, without any front matter its writer gave it, and what it goes by. */
function pageOf(name: string, content: string): PageOut {
  const body = (splitDocument(content)?.body ?? content).trim();
  return {
    name,
    path: pagePath(name),
    title: plainTitle(body, name),
    in_context: name === CONVENTIONS_PAGE,
    body,
  };
}

export const knowledgePages = defineOperation({
  name: 'knowledge.pages',
  title: 'List the conventions, specs and other pages',
  description:
    'The Markdown pages people keep in `.clara/docs` beside the decisions: the conventions first, which every agent’s context pack carries, then specs, retros and the like by name. Each goes by its first heading.',
  input: z.strictObject({}),
  output: z.object({ pages: z.array(pageSummaryOut) }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx) {
    const pages: PageSummary[] = [];
    for (const entry of await tx.storage.list(DOCS_DIR)) {
      // The decisions are a folder below, so they are not pages.
      const name = nameOf(entry.path, DOCS_DIR);
      if (name === undefined) continue;
      const file = await tx.storage.read(entry.path);
      if (file === null) continue;
      const { body: _body, ...summary } = pageOf(name, file.content);
      pages.push(summary);
    }
    pages.sort(
      (a, b) => Number(b.in_context) - Number(a.in_context) || a.name.localeCompare(b.name),
    );
    return { pages };
  },
});

export const knowledgePage = defineOperation({
  name: 'knowledge.page',
  title: 'Read the conventions, a spec or another page',
  description: 'One page from `.clara/docs`, such as the conventions or a spec, with its text.',
  input: z.strictObject({ name: nameIn }),
  output: z.object({ page: pageOut }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx, input) {
    const file = await tx.storage.read(pagePath(input.name));
    if (file === null) {
      const others = (await tx.storage.list(DOCS_DIR))
        .map((entry) => nameOf(entry.path, DOCS_DIR))
        .filter((name) => name !== undefined);
      const near = closest(input.name, others);
      const list = '`clara docs pages` lists them.';
      throw fail(
        'NOT_FOUND',
        `There is no page called ${input.name} in .clara/docs.`,
        near ? `Did you mean ${near}? ${list}` : list,
        { name: input.name },
      );
    }
    return { page: pageOf(input.name, file.content) };
  },
});
