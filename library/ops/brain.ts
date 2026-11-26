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
import { codeMentions } from '../brain/links.js';
import {
  backlinksOf,
  buildVault,
  CODE_FOLDER,
  HOME_PATH,
  isNotePath,
  kindOf,
  type NoteFile,
  REPO_FOLDER,
  SOURCE_FOLDERS,
  searchVault,
  VAULT_FOLDERS,
  VAULT_KINDS,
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
import { normalizeText } from '../format/frontmatter.js';
import { isSafePath } from '../storage/paths.js';
import { defineOperation } from './define.js';
import type { Transaction } from './tx.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
const EVERY_DOOR = ['cli', 'mcp', 'rest', 'sdk'] as const;
const NO_MCP = ['cli', 'rest', 'sdk'] as const;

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
async function vaultOf(tx: Transaction): Promise<Vault> {
  const files = await noteFiles(tx);
  const tickets = new Map([...tx.archivedTickets(), ...tx.liveTickets()]);
  const reader = tx.repo?.sources;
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
    return 'Propose it with clara_knowledge_propose; a person accepts it.';
  }
  return 'Write Markdown files in folders such as docs, phases, people or conversations.';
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
    { path: 'docs/status.md', content: status },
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
    'Lays down the first notes of the second brain, only where nothing is yet: Home, the map of the project; docs/status.md; a note for each person the board names; index.md, the catalogue a chat reads first; and log.md, what was added and when. Running it again changes nothing that is there.',
  input: z.strictObject({}),
  output: z.object({ written: z.array(z.string()), kept: z.array(z.string()) }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  async run(tx) {
    const written: string[] = [];
    const kept: string[] = [];
    const starters = starterNotes(tx.config.name, tx.config.people);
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
  title: 'Bring in the team’s changes',
  description:
    'Pulls the repository the board is in, fast-forward only, so the notes and tickets others pushed show here (D-165). Only `clara serve` pulls; elsewhere, and on the hosted and static boards, the answer says to run `clara sync` instead.',
  input: z.strictObject({}),
  output: z.object({
    /** True when git pulled. */
    pulled: z.boolean(),
    /** The remote branch pulled from, such as `origin/main`. */
    from: z.string().optional(),
    /** What happened, in a sentence. */
    note: z.string(),
  }),
  callers: ['person'],
  doors: ['rest'],
  readOnly: true,
  async run() {
    return {
      pulled: false,
      note: 'This board cannot pull. Run `clara sync` in the project to bring in the team’s changes.',
    };
  },
});
