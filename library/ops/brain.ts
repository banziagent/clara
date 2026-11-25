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
import {
  backlinksOf,
  buildVault,
  HOME_PATH,
  isNotePath,
  kindOf,
  type NoteFile,
  searchVault,
  VAULT_FOLDERS,
  VAULT_KINDS,
  type VaultNote,
  writeRefusal,
} from '../brain/vault.js';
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
});

const linkOut = z.object({ path: z.string(), title: z.string(), kind: z.enum(VAULT_KINDS) });

/** `.clara/people/ada.md`, `/people/ada.md` and `people/ada` all name `people/ada.md`. */
export function notePathOf(raw: string): string {
  let path = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (path.startsWith('.clara/')) path = path.slice('.clara/'.length);
  if (!path.toLowerCase().endsWith('.md')) path = `${path}.md`;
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

async function vaultOf(tx: Transaction): Promise<{ notes: VaultNote[]; files: NoteFile[] }> {
  const files = await noteFiles(tx);
  const tickets = new Map([...tx.archivedTickets(), ...tx.liveTickets()]);
  return { notes: buildVault({ files, tickets, key: tx.config.key }), files };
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
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  async run(tx) {
    const { notes } = await vaultOf(tx);
    return {
      project: { name: tx.config.name, key: tx.config.key },
      folders: VAULT_FOLDERS.map((folder) => ({ ...folder })),
      notes,
    };
  },
});

export const brainRead = defineOperation({
  name: 'brain.read',
  title: 'Read a note',
  description:
    'One note of the second brain with its whole text, the notes it links to and the notes that link to it. Its `version` is what an edit passes back, so two people editing one note never overwrite each other.',
  input: z.strictObject({ path: pathIn }),
  output: z.object({
    note: noteOut,
    text: z.string(),
    version: z.string(),
    links: z.array(linkOut),
    backlinks: z.array(linkOut),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  async run(tx, input) {
    const path = notePathOf(input.path);
    const file = isNotePath(path) ? await tx.storage.read(path) : null;
    const { notes } = await vaultOf(tx);
    const note = notes.find((each) => each.path === path);
    if (file === null || note === undefined) {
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
      text: file.content,
      version: file.tag,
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
    'Lays down the first notes of the second brain, only where nothing is yet: Home, the map of the project; docs/status.md; and a note for each person the board names. Running it again changes nothing that is there.',
  input: z.strictObject({}),
  output: z.object({ written: z.array(z.string()), kept: z.array(z.string()) }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  async run(tx) {
    const written: string[] = [];
    const kept: string[] = [];
    for (const note of starterNotes(tx.config.name, tx.config.people)) {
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
