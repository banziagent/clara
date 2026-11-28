/**
 * The second brain (D-165): the notes in `.clara`, how they link, and reading, finding and
 * writing them. People write notes in the web app or any editor, Obsidian included; a chat
 * reads and writes them with the `clara_brain` tool. Tickets, sprints and releases are notes
 * too, but they change only through their own operations, which keep the log.
 *
 * A note is free Markdown and is shown through the sanitising renderer, like every text on
 * the board.
 */
import { z } from 'zod';
import { actorLink } from '../brain/conversation.js';
import { codeMentions, linkResolver, noteName, relinked, wikilinks } from '../brain/links.js';
import {
  backlinksOf,
  buildVault,
  CODE_FOLDER,
  frontOf,
  HOME_PATH,
  isNotePath,
  kindOf,
  moveRefusal,
  type NoteFile,
  REPO_FOLDER,
  SOURCE_FOLDERS,
  searchVault,
  VAULT_FOLDERS,
  VAULT_KINDS,
  type VaultKind,
  type VaultNote,
  writeRefusal,
} from '../brain/vault.js';
import {
  INDEX_PATH,
  indexBlock,
  indexed,
  LINT_KINDS,
  LOG_PATH,
  lintVault,
  withIndex,
  withLogEntry,
} from '../brain/wiki.js';
import { closest, fail } from '../errors.js';
import { getSection } from '../format/body.js';
import { normalizeText } from '../format/frontmatter.js';
import { slugify } from '../model/ids.js';
import { dateSchema } from '../model/schemas.js';
import type { Ticket } from '../model/types.js';
import { isSafePath } from '../storage/paths.js';
import { idIn } from './common.js';
import { defineOperation } from './define.js';
import type { Transaction } from './tx.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
const EVERY_DOOR = ['cli', 'mcp', 'rest', 'sdk'] as const;

/** The longest note Clara writes, in characters. */
export const NOTE_LIMIT = 200_000;

const pathIn = z
  .string()
  .min(1)
  .max(512)
  .describe('The note’s path in .clara, such as `people/ada.md` or `phases/Phase 1.md`.');

const noteOut = z.object({
  path: z.string(),
  name: z.string(),
  title: z.string(),
  kind: z.enum(VAULT_KINDS),
  tags: z.array(z.string()),
  links: z.array(z.string()),
  ghosts: z.array(z.string()),
  status: z.string().optional(),
  words: z.number().int(),
  virtual: z.literal(true).optional(),
});

const linkOut = z.object({ path: z.string(), title: z.string(), kind: z.enum(VAULT_KINDS) });

/** `.clara/people/ada.md`, `/people/ada.md` and `people/ada` all name `people/ada.md`. */
export function notePathOf(raw: string): string {
  let path = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (path.startsWith('.clara/')) path = path.slice('.clara/'.length);
  // A file of the repository a note names keeps its own name: `@code/cli/run.ts`.
  if (!path.toLowerCase().endsWith('.md') && !path.startsWith(`${CODE_FOLDER}/`)) {
    path = `${path}.md`;
  }
  // A folder or file named with a leading dot is hidden, as in Obsidian, and `.local` is private.
  if (!isSafePath(path) || path.split('/').some((part) => part.startsWith('.'))) {
    throw fail(
      'INVALID_INPUT',
      `${JSON.stringify(raw)} is not a path inside .clara.`,
      'Give a relative path with forward slashes, such as people/ada.md.',
    );
  }
  return path;
}

/** Every note's path and text: tickets from the board already read, the rest from storage. */
async function noteFiles(tx: Transaction): Promise<NoteFile[]> {
  const files: NoteFile[] = [];
  const tickets = new Map([...tx.archivedTickets(), ...tx.liveTickets()]);
  for (const entry of await tx.storage.list('')) {
    if (!isNotePath(entry.path)) continue;
    const kind = kindOf(entry.path);
    if (kind === 'ticket') {
      const id = entry.path.slice(entry.path.indexOf('/') + 1, -3);
      const ticket = tickets.get(id);
      if (ticket !== undefined) {
        files.push({ path: entry.path, content: ticket.body });
        continue;
      }
    }
    const file = await tx.storage.read(entry.path);
    if (file !== null) files.push({ path: entry.path, content: file.content });
  }
  return files;
}

/** What the brain reads of the repository when the config names nothing (D-170). */
export const DEFAULT_SOURCES: readonly string[] = ['README.md', 'CHANGELOG.md', 'docs/**/*.md'];

interface Vault {
  notes: VaultNote[];
  /** The text of every note that has one: the board's files, then the repository's documents. */
  files: NoteFile[];
  /** Documents the patterns matched that were not read: too big, a link, or outside. */
  skipped: number;
}

/**
 * The whole vault: the board's notes, the notes the board makes from its tickets, and, where
 * there is a checkout, the repository's documents and the files any of them names.
 */
async function vaultOf(tx: Transaction, options: { sources?: boolean } = {}): Promise<Vault> {
  const files = await noteFiles(tx);
  const tickets = new Map([...tx.archivedTickets(), ...tx.liveTickets()]);
  const reader = options.sources === false ? undefined : tx.repo?.sources;
  let sources: NoteFile[] = [];
  let code = new Set<string>();
  let skipped = 0;
  if (reader !== undefined) {
    const board = reader.board;
    const read = await reader.documents(tx.config.brain?.sources ?? DEFAULT_SOURCES);
    skipped = read.skipped;
    // The board's own folder is read as the board, never twice.
    const outside = read.files.filter(
      (file) => board === undefined || !file.path.startsWith(`${board}/`),
    );
    sources = outside.map((file) => ({
      path: `${REPO_FOLDER}/${file.path}`,
      content: file.content,
    }));
    const documents = new Set(outside.map((file) => file.path));
    const named = new Set<string>();
    for (const file of [...files, ...sources]) {
      for (const path of codeMentions(file.content)) {
        if (!documents.has(path) && (board === undefined || !path.startsWith(`${board}/`))) {
          named.add(path);
        }
      }
    }
    code = await reader.existing([...named]);
  }
  const notes = buildVault({
    files,
    tickets,
    key: tx.config.key,
    people: tx.config.people,
    sources,
    code,
    ...(reader?.board === undefined ? {} : { boardDir: reader.board }),
  });
  return { notes, files: [...files, ...sources], skipped };
}

/** A note of the brain a chat on a ticket is given, with why it was chosen. */
export interface BrainPiece {
  path: string;
  title: string;
  kind: VaultKind;
  why: string[];
  /** Its text without front matter. */
  text: string;
}

/** Where a status note keeps what is happening now. */
export const STATUS_PATH = 'docs/status.md';
const NOW_TITLE = 'Now';

// Kinds a ticket's pack already carries in its own way, or that hold no text worth reading.
const NOT_FOR_A_PACK = new Set<VaultKind>([
  'ticket',
  'sprint',
  'release',
  'decision',
  'playbook',
  'source',
  'code',
  'tag',
  'agent',
  'brief',
]);
const NOT_FOR_A_PACK_PATHS = new Set([HOME_PATH, INDEX_PATH, LOG_PATH, STATUS_PATH]);

// Words of a title too common to find anything by.
const COMMON = new Set(
  'about after again also and are because been before being both but can could does from have into its just made make more most must not only other over same should some such than that the their them then there these they this those through under until very want was were what when where which while who will with would your'.split(
    ' ',
  ),
);

/**
 * The notes of the brain a chat on `ticket` should read first (D-171): those that link to the
 * ticket, its epic, its parent or what it builds on, then those that share a label or the
 * title's words. The same board always gives the same notes; no model is asked. Notes the
 * pack carries already, decisions and playbooks among them, are left to it.
 */
export async function brainFor(
  tx: Transaction,
  ticket: Ticket,
): Promise<{ now?: string; notes: BrainPiece[] }> {
  const { notes, files } = await vaultOf(tx, { sources: false });
  const texts = new Map(files.map((file) => [file.path, file.content]));
  const statusText = texts.get(STATUS_PATH);
  const nowSection =
    statusText === undefined ? undefined : getSection(frontOf(statusText).body, NOW_TITLE);
  const now = nowSection === undefined || nowSection === '' ? undefined : nowSection;

  const pathOf = new Map(
    notes.filter((note) => note.kind === 'ticket').map((n) => [n.name, n.path]),
  );
  const scored = new Map<string, { score: number; why: string[] }>();
  const add = (path: string, score: number, why: string) => {
    const entry = scored.get(path) ?? { score: 0, why: [] };
    entry.score += score;
    if (!entry.why.includes(why)) entry.why.push(why);
    scored.set(path, entry);
  };
  const named: [string | undefined, number][] = [
    [ticket.id, 8],
    [ticket.epic, 5],
    [ticket.parent, 4],
    ...ticket.depends_on.map((id): [string, number] => [id, 3]),
  ];
  for (const [id, weight] of named) {
    const path = id === undefined ? undefined : pathOf.get(id);
    if (path === undefined || id === undefined) continue;
    for (const note of backlinksOf(notes, path)) add(note.path, weight, `links to ${id}`);
  }
  const fit = new Set(
    notes
      .filter(
        (note) =>
          note.virtual !== true &&
          !NOT_FOR_A_PACK.has(note.kind) &&
          !NOT_FOR_A_PACK_PATHS.has(note.path),
      )
      .map((note) => note.path),
  );
  const candidates = notes.filter((note) => fit.has(note.path));
  for (const label of ticket.labels) {
    for (const hit of searchVault(candidates, texts, `tag:${label}`, 20)) {
      add(hit.path, 2, `tag ${label}`);
    }
  }
  const words = [
    ...new Set(
      ticket.title
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word.length >= 4 && !COMMON.has(word)),
    ),
  ].slice(0, 6);
  for (const word of words) {
    for (const hit of searchVault(candidates, texts, word, 20)) {
      if (hit.score >= 3) add(hit.path, 1, `says “${word}”`);
    }
  }
  const byPath = new Map(notes.map((note) => [note.path, note]));
  const chosen = [...scored.entries()]
    .filter(([path]) => fit.has(path))
    .sort(([a, x], [b, y]) => y.score - x.score || a.localeCompare(b, 'en'))
    .map(([path, { why }]): BrainPiece => {
      const note = byPath.get(path) as VaultNote;
      return {
        path,
        title: note.title,
        kind: note.kind,
        why,
        text: frontOf(texts.get(path) ?? '').body.trim(),
      };
    })
    .filter((piece) => piece.text !== '');
  return { ...(now === undefined ? {} : { now }), notes: chosen };
}

const linkOf = (note: VaultNote) => ({ path: note.path, title: note.title, kind: note.kind });

export const brainMap = defineOperation({
  name: 'brain.map',
  title: 'Map the second brain',
  description:
    'Every note in .clara, from tickets to people, phases and conversations, with what each links to: the graph and the file tree of the project’s second brain.',
  input: z.strictObject({}),
  output: z.object({
    project: z.object({ name: z.string(), key: z.string() }),
    folders: z.array(
      z.object({ folder: z.string(), kind: z.enum(VAULT_KINDS), holds: z.string() }),
    ),
    notes: z.array(noteOut),
    /** Documents of the repository the patterns matched but the brain did not read. */
    skipped: z.number().int(),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  async run(tx) {
    const { notes, skipped } = await vaultOf(tx);
    return {
      project: { name: tx.config.name, key: tx.config.key },
      folders: [...VAULT_FOLDERS, ...SOURCE_FOLDERS].map((folder) => ({ ...folder })),
      notes,
      skipped,
    };
  },
});

export const brainRead = defineOperation({
  name: 'brain.read',
  title: 'Read a note',
  description:
    'One note of the second brain with its whole text, the notes it links to and the notes that link to it. Its `version` is what an edit passes back, so two people editing one note never overwrite each other. A note the board makes from its tickets, such as a label, has no text and no version until someone writes it; a document of the repository, under @repo/, is read only.',
  input: z.strictObject({ path: pathIn }),
  output: z.object({
    note: noteOut,
    text: z.string(),
    /** Absent for a note with no file of the board: one the board makes, or the repository's. */
    version: z.string().optional(),
    links: z.array(linkOut),
    backlinks: z.array(linkOut),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  async run(tx, input) {
    const path = notePathOf(input.path);
    const file = isNotePath(path) ? await tx.storage.read(path) : null;
    const { notes, files } = await vaultOf(tx);
    const note = notes.find((each) => each.path === path);
    const fileless = note !== undefined && (note.virtual === true || path.startsWith('@'));
    if ((file === null && !fileless) || note === undefined) {
      const near = closest(
        path,
        notes.map((each) => each.path),
      );
      throw fail(
        'NOT_FOUND',
        `There is no note at ${path}.`,
        near === undefined
          ? 'Search the notes with `clara brain search`.'
          : `Did you mean ${near}?`,
        { path },
      );
    }
    const byPath = new Map(notes.map((each) => [each.path, each]));
    return {
      note,
      text: file?.content ?? files.find((each) => each.path === path)?.content ?? '',
      ...(file === null ? {} : { version: file.tag }),
      links: note.links.flatMap((link) => {
        const found = byPath.get(link);
        return found === undefined ? [] : [linkOf(found)];
      }),
      backlinks: backlinksOf(notes, path).map(linkOf),
    };
  },
});

export const brainSearch = defineOperation({
  name: 'brain.search',
  title: 'Search the second brain',
  description:
    'Finds notes by their words, the best first, each with a line around the first match. Every word must be in the note. `in:people` keeps to a folder, `kind:decision` to a kind of note, and `tag:auth` to a tag; an empty query lists the notes.',
  input: z.strictObject({
    query: z.string().max(500).default('').describe('Words to find, with in:, kind: or tag:.'),
    limit: z.number().int().min(1).max(100).default(20),
  }),
  output: z.object({
    hits: z.array(
      z.object({
        path: z.string(),
        title: z.string(),
        kind: z.enum(VAULT_KINDS),
        snippet: z.string(),
        score: z.number(),
      }),
    ),
    total: z.number().int(),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  async run(tx, input) {
    const { notes, files } = await vaultOf(tx);
    const texts = new Map(files.map((file) => [file.path, file.content]));
    const all = searchVault(notes, texts, input.query, notes.length);
    return { hits: all.slice(0, input.limit), total: all.length };
  },
});

export const brainWrite = defineOperation({
  name: 'brain.write',
  title: 'Write a note',
  description:
    'Writes a note of the second brain, whole: a new one, or an edit of one you read, with the `version` that read gave, so nothing someone else wrote since is lost. Link other notes with [[wikilinks]] and name tickets by id. Tickets, sprints and releases change through their own commands; an agent proposes playbooks and decisions as drafts instead.',
  input: z.strictObject({
    path: pathIn,
    text: z
      .string()
      .max(NOTE_LIMIT, `must be at most ${NOTE_LIMIT} characters`)
      .describe('The whole text of the note, in Markdown.'),
    version: z
      .string()
      .max(200)
      .optional()
      .describe('The version `brain.read` gave. Leave it out only for a note that is new.'),
  }),
  output: z.object({
    path: z.string(),
    version: z.string().optional(),
    created: z.boolean(),
    changed: z.boolean(),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx, input) {
    const path = notePathOf(input.path);
    const why = writeRefusal(path, tx.isAgent);
    if (why !== undefined) {
      throw fail(
        'INVALID_INPUT',
        `Clara does not write ${path} as a note: ${why}.`,
        hintFor(path),
        {
          path,
        },
      );
    }
    const file = await tx.storage.read(path);
    if (file === null && input.version !== undefined) {
      throw fail(
        'STALE_EDIT',
        `${path} is gone since you read it.`,
        'Leave out the version to write it again as a new note.',
        { path },
      );
    }
    if (file !== null && input.version !== file.tag) {
      throw fail(
        'STALE_EDIT',
        input.version === undefined
          ? `There is already a note at ${path}.`
          : `${path} has changed since you read it.`,
        'Read it again, and make your change on top of what is there now.',
        { path },
      );
    }
    const normal = normalizeText(input.text);
    const text = normal.endsWith('\n') || normal === '' ? normal : `${normal}\n`;
    if (file !== null && text === file.content) {
      return { path, version: file.tag, created: false, changed: false };
    }
    tx.writeFile(path, text, file?.tag ?? null);
    tx.emit('doc_saved', { data: { path } });
    return { path, created: file === null, changed: true };
  },
});

/** Refuses a path the caller may not write as a note, with the hint that says where it goes. */
function mayWrite(tx: Transaction, path: string): void {
  const why = writeRefusal(path, tx.isAgent);
  if (why === undefined) return;
  throw fail('INVALID_INPUT', `Clara does not write ${path} as a note: ${why}.`, hintFor(path), {
    path,
  });
}

/** Refuses moving or deleting a note the board reads by its fixed name. */
function mayMove(path: string): void {
  const why = moveRefusal(path);
  if (why === undefined) return;
  throw fail(
    'INVALID_INPUT',
    `Clara does not move or delete ${path}: ${why}.`,
    'Edit it in place instead.',
    {
      path,
    },
  );
}

/** The note at a path as it is now, refused when it is not there or changed since it was read. */
async function noteNow(tx: Transaction, path: string, version: string | undefined) {
  const file = await tx.storage.read(path);
  if (file === null) {
    throw fail('NOT_FOUND', `There is no note at ${path}.`, '`clara brain` lists the notes.', {
      path,
    });
  }
  if (version !== undefined && version !== file.tag) {
    throw fail(
      'STALE_EDIT',
      `${path} has changed since you read it.`,
      'Read it again, and decide on what is there now.',
      { path },
    );
  }
  if (version === undefined && tx.isAgent) {
    throw fail(
      'INVALID_INPUT',
      `An agent names the version it read before it moves or deletes ${path}.`,
      'Read the note, then pass the version the read gave.',
      { path },
    );
  }
  return file;
}

export const brainRename = defineOperation({
  name: 'brain.rename',
  title: 'Rename or move a note',
  description:
    'Gives a note a new name or folder, and points every [[link]] to it at the new place, in one change. A link written in a note the caller may not write, such as a ticket, is left and listed. An agent passes the version `brain.read` gave.',
  input: z.strictObject({
    path: pathIn,
    to: pathIn.describe(
      'Where the note goes, such as `people/ada-lovelace.md` or `phases/Phase 2.md`.',
    ),
    version: z
      .string()
      .max(200)
      .optional()
      .describe('The version `brain.read` gave; an agent always passes it.'),
  }),
  output: z.object({
    path: z.string(),
    to: z.string(),
    relinked: z.array(z.string()),
    left: z.array(z.string()),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx, input) {
    const from = notePathOf(input.path);
    const to = notePathOf(input.to);
    mayWrite(tx, from);
    mayWrite(tx, to);
    mayMove(from);
    const file = await noteNow(tx, from, input.version);
    if (to.toLowerCase() === from.toLowerCase() && to === from) {
      return { path: from, to, relinked: [], left: [] };
    }
    if (to.toLowerCase() !== from.toLowerCase() && (await tx.storage.read(to)) !== null) {
      throw fail(
        'ALREADY_EXISTS',
        `There is already a note at ${to}.`,
        'Choose another name, or merge the two notes by hand.',
        { path: to },
      );
    }
    const files = await noteFiles(tx);
    const paths = files.map((note) => note.path);
    const before = linkResolver(paths);
    const after = linkResolver([...paths.filter((path) => path !== from), to]);
    const bare = noteName(to);
    const target = after(bare) === to ? bare : to.slice(0, -'.md'.length);
    const names = (link: string) => before(link) === from;
    const relinkedPaths: string[] = [];
    const left: string[] = [];
    tx.writeFile(from, null, file.tag);
    for (const note of files) {
      const own = note.path === from;
      const content = own ? file.content : note.content;
      if (!wikilinks(content).some((link) => names(link.target))) {
        if (own) tx.writeFile(to, content, null);
        continue;
      }
      if (!own && writeRefusal(note.path, tx.isAgent) !== undefined) {
        left.push(note.path);
        continue;
      }
      const text = relinked(content, names, target);
      if (own) {
        tx.writeFile(to, text, null);
        continue;
      }
      const now = await tx.storage.read(note.path);
      if (now === null) continue;
      tx.writeFile(note.path, relinked(now.content, names, target), now.tag);
      relinkedPaths.push(note.path);
    }
    tx.emit('doc_saved', { data: { path: to, from } });
    return { path: from, to, relinked: relinkedPaths, left };
  },
});

export const brainDelete = defineOperation({
  name: 'brain.delete',
  title: 'Delete a note',
  description:
    'Deletes a note of the second brain. The notes that link to it are listed, as their links now lead nowhere; git keeps the note, and Undo puts it back. An agent passes the version `brain.read` gave.',
  input: z.strictObject({
    path: pathIn,
    version: z
      .string()
      .max(200)
      .optional()
      .describe('The version `brain.read` gave; an agent always passes it.'),
  }),
  output: z.object({ path: z.string(), linked_from: z.array(z.string()) }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx, input) {
    const path = notePathOf(input.path);
    mayWrite(tx, path);
    mayMove(path);
    const file = await noteNow(tx, path, input.version);
    const { notes } = await vaultOf(tx, { sources: false });
    const linkedFrom = backlinksOf(notes, path)
      .map((note) => note.path)
      .filter((from) => from !== path);
    tx.writeFile(path, null, file.tag);
    tx.emit('doc_deleted', { data: { path } });
    return { path, linked_from: linkedFrom };
  },
});

function hintFor(path: string): string {
  if (path.startsWith('@')) {
    return 'Edit the file in the repository, or write a note in docs or notes that links to it.';
  }
  if (path.startsWith('tickets/') || path.startsWith('archive/')) {
    return 'Edit the ticket with `clara edit`, or open it on the board.';
  }
  if (path.startsWith('sprints/') || path.startsWith('releases/')) {
    return 'Use `clara sprint` or `clara release`.';
  }
  if (path.startsWith('playbooks/') || path.startsWith('docs/decisions/')) {
    return 'Propose it with clara_brain, action propose; a person accepts it.';
  }
  return 'Write Markdown files in folders such as docs, phases, people or conversations.';
}

/** What each folder `brain.init` starts holds, for the note it leaves in an empty one. */
const FOLDER_NOTES: readonly { folder: string; title: string; text: string }[] = [
  {
    folder: 'phases',
    title: 'Phases',
    text: 'The stages of the plan, one note each, linking the tickets in it.',
  },
  {
    folder: 'meetings',
    title: 'Meetings',
    text: 'Planning, standups, reviews and retros, one note each by date. `clara meeting "Sprint 2 planning" --from notes.md` files one, and so does a chat you tell about a meeting.',
  },
  {
    folder: 'conversations',
    title: 'Conversations',
    text: 'What each chat on a ticket did and decided. Clara writes one when work is handed in, and adds a round each time it comes back from review.',
  },
  {
    folder: 'daily',
    title: 'Daily notes',
    text: 'One note per day, named by its date. `clara brain capture daily --text "..."` adds to today’s.',
  },
  { folder: 'notes', title: 'Notes', text: 'Anything else worth keeping.' },
];

/** The note `brain.init` leaves in an empty folder, saying what goes there. */
export function folderNote(folder: string, title: string, text: string): NoteFile {
  return {
    path: `${folder}/README.md`,
    content: [
      '---',
      'tags: [folder]',
      '---',
      `# ${title}`,
      '',
      text,
      '',
      'Back to [[Home]].',
      '',
    ].join('\n'),
  };
}

/** The note `brain.init` writes for a repository the tickets name. */
export function repoNote(name: string, project: string): NoteFile | undefined {
  const slug = slugify(name.replace(/^https?:\/\/[^/]+\//, '').replace(/\.git$/, ''), 60);
  if (slug === '') return undefined;
  return {
    path: `repos/${slug}.md`,
    content: [
      '---',
      'tags: [repo]',
      `repo: ${JSON.stringify(name)}`,
      '---',
      `# ${name}`,
      '',
      `A repository the work of [[Home|${project}]] is in. Say what lives here, how to run it and who owns it.`,
      '',
    ].join('\n'),
  };
}

/** The notes `brain.init` lays down, when they are not there yet. */
export function starterNotes(name: string, people: readonly string[]): NoteFile[] {
  const folders = VAULT_FOLDERS.filter(
    (folder) => !['tickets', 'archive', 'sprints', 'releases', 'agents'].includes(folder.folder),
  );
  const home = [
    '---',
    'tags: [home]',
    '---',
    `# ${name}`,
    '',
    'The map of this project. The board keeps the work; these notes keep what the team knows.',
    'Link a note with [[its name]], and name a ticket by its id.',
    '',
    '## Start here',
    '',
    '- [[idea|The brief]]: what the project is for, who it is for, and what done looks like.',
    '- [[status|Status]]: where the work stands now.',
    '',
    '## Folders',
    '',
    ...folders.map((folder) => `- \`${folder.folder}\`: ${folder.holds}.`),
    '',
  ].join('\n');
  const status = [
    '---',
    'tags: [status]',
    '---',
    '# Status',
    '',
    `Where ${name} stands. A chat updates it when work lands; anyone may edit it.`,
    '',
    '## Now',
    '',
    '## Next',
    '',
    '## Risks',
    '',
    'Back to [[Home]].',
    '',
  ].join('\n');
  const notes: NoteFile[] = [
    { path: HOME_PATH, content: home },
    { path: STATUS_PATH, content: status },
  ];
  for (const person of people) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(person)) continue;
    notes.push({
      path: `people/${person}.md`,
      content: [
        '---',
        'tags: [person]',
        'role:',
        '---',
        `# ${person}`,
        '',
        `Works on [[Home|${name}]].`,
        '',
        '## Owns',
        '',
        '## Notes',
        '',
      ].join('\n'),
    });
  }
  return notes;
}

export const brainInit = defineOperation({
  name: 'brain.init',
  title: 'Start the second brain',
  description:
    'Lays down the first notes of the second brain, only where nothing is yet: Home, the map of the project; docs/status.md; a note for each person the board names; a note in each empty folder (phases, meetings, conversations, daily, notes) saying what goes there; a note for each repository the tickets name; index.md, the catalogue a chat reads first; and log.md, what was added and when. Running it again changes nothing that is there.',
  input: z.strictObject({}),
  output: z.object({ written: z.array(z.string()), kept: z.array(z.string()) }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx) {
    const written: string[] = [];
    const kept: string[] = [];
    const starters = starterNotes(tx.config.name, tx.config.people);
    for (const { folder, title, text } of FOLDER_NOTES) {
      const note = folderNote(folder, title, text);
      const there = await tx.storage.list(folder);
      // A folder that holds notes already says what it is for.
      if (there.length === 0 || there.some((entry) => entry.path === note.path))
        starters.push(note);
    }
    const repos = new Set<string>();
    for (const ticket of [...tx.liveTickets().values(), ...tx.archivedTickets().values()]) {
      for (const repo of ticket.repos ?? []) repos.add(repo);
    }
    for (const repo of [...repos].sort()) {
      const note = repoNote(repo, tx.config.name);
      if (note !== undefined && !starters.some((each) => each.path === note.path))
        starters.push(note);
    }
    const notes = buildVault({ files: starters, tickets: new Map(), key: tx.config.key });
    const texts = new Map(starters.map((note) => [note.path, note.content]));
    starters.push(
      { path: INDEX_PATH, content: withIndex(undefined, indexBlock(notes, texts), tx.config.name) },
      {
        path: LOG_PATH,
        content: withLogEntry(undefined, tx.today, 'init', 'The brain is started', tx.config.name),
      },
    );
    for (const note of starters) {
      if ((await tx.storage.read(note.path)) !== null) {
        kept.push(note.path);
        continue;
      }
      tx.writeFile(note.path, note.content, null);
      written.push(note.path);
    }
    if (written.length > 0) tx.emit('doc_saved', { data: { path: HOME_PATH, paths: written } });
    return { written, kept };
  },
});

export const brainLint = defineOperation({
  name: 'brain.lint',
  title: 'Check the second brain',
  description:
    'What the brain has lost track of, what is broken first: links to pages not written, an index that lists pages gone or misses new ones, tickets in no epic, decisions no ticket names, labels on three or more tickets with no page, pages nothing links, and documents of the repository nothing links. Run it at the end of a sprint, and fix what it finds.',
  input: z.strictObject({
    limit: z.number().int().min(1).max(500).default(100).describe('The most findings to give.'),
  }),
  output: z.object({
    findings: z.array(z.object({ kind: z.enum(LINT_KINDS), path: z.string(), note: z.string() })),
    /** How many there are of each kind, all of them, however many `findings` gives. */
    counts: z.record(z.string(), z.number().int()),
    total: z.number().int(),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  async run(tx, input) {
    const { notes } = await vaultOf(tx);
    const index = await tx.storage.read(INDEX_PATH);
    const all = lintVault({
      notes,
      tickets: tx.liveTickets().values(),
      ...(index === null ? {} : { index: index.content }),
    });
    const counts: Record<string, number> = {};
    for (const finding of all) counts[finding.kind] = (counts[finding.kind] ?? 0) + 1;
    return { findings: all.slice(0, input.limit), counts, total: all.length };
  },
});

export const brainIndex = defineOperation({
  name: 'brain.index',
  title: 'Write the index',
  description:
    'Writes the catalogue in index.md again from the pages there are now, a line on each, and adds an entry to log.md. Only the part between the `clara:index` markers changes; what anyone wrote around it is kept.',
  input: z.strictObject({}),
  output: z.object({ path: z.string(), pages: z.number().int(), changed: z.boolean() }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx) {
    const { notes, files } = await vaultOf(tx);
    const texts = new Map(files.map((file) => [file.path, file.content]));
    const pages = notes.filter(indexed).length;
    const current = await tx.storage.read(INDEX_PATH);
    const text = withIndex(current?.content, indexBlock(notes, texts), tx.config.name);
    if (current !== null && text === current.content) {
      return { path: INDEX_PATH, pages, changed: false };
    }
    tx.writeFile(INDEX_PATH, text, current?.tag ?? null);
    const log = await tx.storage.read(LOG_PATH);
    tx.writeFile(
      LOG_PATH,
      withLogEntry(log?.content, tx.today, 'index', `${pages} pages`, tx.config.name),
      log?.tag ?? null,
    );
    tx.emit('doc_saved', { data: { path: INDEX_PATH, paths: [INDEX_PATH, LOG_PATH] } });
    return { path: INDEX_PATH, pages, changed: true };
  },
});

export const brainPull = defineOperation({
  name: 'brain.pull',
  title: 'Sync the board with the team',
  description:
    'Pulls the repository the board is in, fast-forward only, so the notes and tickets others pushed show here, then commits the board’s waiting files and pushes them when the branch tracks a remote one and every commit it lacks is the board’s (D-165). A board kept on this machine (`brain.private`) is only pulled. Only `clara serve` syncs; elsewhere, and on the hosted and static boards, the answer says to run `clara sync` instead.',
  input: z.strictObject({}),
  output: z.object({
    /** True when git pulled. */
    pulled: z.boolean(),
    /** The remote branch pulled from, such as `origin/main`. */
    from: z.string().optional(),
    /** The commit the board's waiting files went into. */
    committed: z.string().optional(),
    /** How many board files that commit took. */
    files: z.number().int().optional(),
    /** The remote branch pushed to. */
    pushed: z.string().optional(),
    /** True when the board is kept on this machine, out of git. */
    kept: z.boolean().optional(),
    /** What happened, in a sentence. */
    note: z.string(),
  }),
  callers: ['person'],
  doors: ['rest'],
  readOnly: true,
  async run() {
    return {
      pulled: false,
      note: 'This board cannot sync. Run `clara sync --push` in the project to bring in the team’s changes and share yours.',
    };
  },
});

/** What `brain.capture` files, and where. */
export const CAPTURE_KINDS = ['meeting', 'conversation', 'daily'] as const;
export const MEETING_TYPES = [
  'planning',
  'standup',
  'review',
  'retro',
  'demo',
  'one-on-one',
  'other',
] as const;
const CAPTURE_FOLDER: Record<(typeof CAPTURE_KINDS)[number], string> = {
  meeting: 'meetings',
  conversation: 'conversations',
  daily: 'daily',
};

const attendeeIn = z
  .string()
  .trim()
  .regex(
    /^(agent:)?[a-z0-9][a-z0-9._-]{0,39}$/i,
    'must be a person’s name such as ana, or an agent such as agent:claude',
  );

/** Where a captured note goes: `meetings/2026-11-27-sprint-2-planning.md`, `daily/2026-11-27.md`. */
export function capturePath(
  kind: (typeof CAPTURE_KINDS)[number],
  day: string,
  title: string,
): string {
  if (kind === 'daily') return `${CAPTURE_FOLDER.daily}/${day}.md`;
  const slug = slugify(title, 60);
  return `${CAPTURE_FOLDER[kind]}/${day}${slug === '' ? '' : `-${slug}`}.md`;
}

/** The first text of a captured note: front matter, a heading, who was there and what it was about. */
export function capturedNote(input: {
  kind: (typeof CAPTURE_KINDS)[number];
  title: string;
  day: string;
  type?: string;
  people: string[];
  tickets: string[];
  text: string;
}): string {
  const list = (items: string[]) => `[${items.map((item) => JSON.stringify(item)).join(', ')}]`;
  const tags = [input.kind, ...(input.type === undefined ? [] : [input.type])];
  const front = [
    '---',
    `title: ${JSON.stringify(input.title)}`,
    `type: ${input.kind}`,
    ...(input.type === undefined ? [] : [`meeting: ${input.type}`]),
    `date: ${input.day}`,
    ...(input.people.length === 0 ? [] : [`people: ${list(input.people)}`]),
    ...(input.tickets.length === 0 ? [] : [`tickets: ${list(input.tickets)}`]),
    `tags: ${list(tags)}`,
    '---',
  ];
  const about: string[] = [];
  if (input.people.length > 0) about.push(`With ${input.people.map(actorLink).join(', ')}.`);
  if (input.tickets.length > 0) {
    about.push(`About ${input.tickets.map((id) => `[[${id}]]`).join(', ')}.`);
  }
  return `${[
    ...front,
    `# ${input.title}`,
    '',
    ...(about.length === 0 ? [] : [about.join(' '), '']),
    input.text.trim(),
  ].join('\n')}\n`;
}

/**
 * Files a note the way `brain.capture` does, for the operations that write one as they go (a
 * sprint's planning and retro): the note, or a later part of it, and a line in `log.md`. The
 * tickets are ids already checked. Emits nothing; the caller's event says what happened.
 */
export async function captureNote(
  tx: Transaction,
  input: {
    kind: (typeof CAPTURE_KINDS)[number];
    title?: string | undefined;
    type?: (typeof MEETING_TYPES)[number] | undefined;
    people: string[];
    tickets: string[];
    text: string;
    date?: string | undefined;
  },
): Promise<{ path: string; created: boolean }> {
  const day = input.date ?? tx.today;
  const title = input.title ?? day;
  const path = capturePath(input.kind, day, title);
  const file = await tx.storage.read(path);
  const text =
    file === null
      ? capturedNote({
          kind: input.kind,
          title,
          day,
          ...(input.type === undefined ? {} : { type: input.type }),
          people: input.people,
          tickets: input.tickets,
          text: input.text,
        })
      : `${file.content.replace(/\s*$/, '')}\n\n## Later, ${tx.ts.slice(11, 16)} UTC\n\n${input.text.trim()}\n`;
  tx.writeFile(path, normalizeText(text), file?.tag ?? null);
  const log = await tx.storage.read(LOG_PATH);
  tx.writeFile(
    LOG_PATH,
    withLogEntry(log?.content, tx.today, input.kind, title, tx.config.name),
    log?.tag ?? null,
  );
  return { path, created: file === null };
}

export const brainCapture = defineOperation({
  name: 'brain.capture',
  title: 'Write down a meeting, a chat or the day',
  description:
    'Files what was said in the second brain, where every chat and person finds it: a meeting (planning, standup, review, retro, demo, one-on-one) in `meetings/`, a chat in `conversations/`, or the day in `daily/<date>.md`. The note gets front matter, a heading and links to the people and tickets named, and a line in `log.md`. Capturing the same title on the same day again adds to that note instead of starting another. Decisions are proposed with `docs propose decision`, which a person accepts.',
  input: z.strictObject({
    kind: z.enum(CAPTURE_KINDS).describe('meeting, conversation or daily.'),
    title: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe('Such as "Sprint 2 planning". A daily note is named by its date.'),
    type: z
      .enum(MEETING_TYPES)
      .optional()
      .describe('For a meeting: planning, standup, review, retro, demo, one-on-one or other.'),
    people: z
      .array(attendeeIn)
      .max(50)
      .default([])
      .describe('Who was there: people by name, agents as agent:<name>.'),
    tickets: z.array(idIn).max(100).default([]).describe('Tickets it was about, by id.'),
    text: z
      .string()
      .trim()
      .min(1, 'must not be empty')
      .max(200_000)
      .describe('What was said and decided, in Markdown.'),
    date: dateSchema.optional().describe('The day it happened. Default: today.'),
  }),
  output: z.object({ path: z.string(), created: z.boolean() }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx, input) {
    if (input.kind !== 'daily' && input.title === undefined) {
      throw fail(
        'INVALID_INPUT',
        `A ${input.kind} note needs a title.`,
        'Give one, such as "Sprint 2 planning".',
      );
    }
    if (input.type !== undefined && input.kind !== 'meeting') {
      throw fail(
        'INVALID_INPUT',
        'Only a meeting has a type.',
        'Leave out type, or capture a meeting.',
      );
    }
    const tickets = input.tickets.map((id) => tx.anyTicket(id).id);
    const { path, created } = await captureNote(tx, { ...input, tickets });
    tx.emit('doc_saved', { data: { path, paths: [path, LOG_PATH] } });
    return { path, created };
  },
});
