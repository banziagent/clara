/**
 * The project's second brain (D-165): every Markdown file in `.clara` is a note, and the notes
 * link to each other. A ticket links to its epic, its sprint, the tickets it depends on, its
 * person and its repositories; any note links with `[[wikilinks]]` and by naming a ticket id.
 * The folders say what a note is about, in plain words, so a person finds a note by browsing
 * and an agent by asking.
 *
 * Nothing here reads the disk: it works on text it is given, so the hosted board and the tests
 * build the same vault.
 */
import { splitDocument } from '../format/frontmatter.js';
import { plainTitle } from '../format/records.js';
import { parseYamlMap } from '../format/yaml.js';
import type { Ticket } from '../model/types.js';
import {
  codeMentions,
  joinRepoPath,
  linkResolver,
  markdownLinks,
  noteName,
  ticketMentions,
  wikilinks,
} from './links.js';

export { isNotePath, moveRefusal, writeRefusal } from './writers.js';

/** What a note is, read from where it sits. */
export const VAULT_KINDS = [
  'home',
  'brief',
  'ticket',
  'sprint',
  'release',
  'phase',
  'person',
  'conversation',
  'meeting',
  'decision',
  'playbook',
  'repo',
  'daily',
  'agent',
  'doc',
  'note',
  'tag',
  'source',
  'code',
] as const;
export type VaultKind = (typeof VAULT_KINDS)[number];

/**
 * The folders of the vault and what each holds. The board's own folders come first; the rest
 * are the brain's, made by `clara brain init` and written by people and chats.
 */
export const VAULT_FOLDERS: readonly { folder: string; kind: VaultKind; holds: string }[] = [
  { folder: 'tickets', kind: 'ticket', holds: 'one file per ticket on the board' },
  { folder: 'archive', kind: 'ticket', holds: 'one file per archived ticket' },
  { folder: 'sprints', kind: 'sprint', holds: 'one file per sprint' },
  { folder: 'releases', kind: 'release', holds: 'one file per release' },
  { folder: 'phases', kind: 'phase', holds: 'the stages of the plan, each linking its tickets' },
  { folder: 'people', kind: 'person', holds: 'who works on the project and what they own' },
  {
    folder: 'conversations',
    kind: 'conversation',
    holds: 'what each chat on a ticket did and decided, one note per ticket',
  },
  {
    folder: 'meetings',
    kind: 'meeting',
    holds: 'planning, standups, reviews and retros, one note each by date',
  },
  { folder: 'docs/decisions', kind: 'decision', holds: 'a choice made, and why' },
  { folder: 'playbooks', kind: 'playbook', holds: 'how to do something in this project' },
  { folder: 'repos', kind: 'repo', holds: 'one note per repository the work is in' },
  { folder: 'daily', kind: 'daily', holds: 'one note per day, by date' },
  { folder: 'agents', kind: 'agent', holds: 'one file per agent profile' },
  { folder: 'docs', kind: 'doc', holds: 'status, specs, research, conventions' },
  { folder: 'notes', kind: 'note', holds: 'anything else worth keeping' },
  { folder: 'tags', kind: 'tag', holds: 'one page per label, when a label needs explaining' },
];

/**
 * Folders that are not in `.clara`: the repository's own documents and the files tickets and
 * notes name (D-170). Their names start with `@`, which no folder of the board does, so the two
 * never meet; they are read here and never written.
 */
export const REPO_FOLDER = '@repo';
export const CODE_FOLDER = '@code';
export const SOURCE_FOLDERS: readonly { folder: string; kind: VaultKind; holds: string }[] = [
  { folder: REPO_FOLDER, kind: 'source', holds: 'the repository’s own documents, read only' },
  { folder: CODE_FOLDER, kind: 'code', holds: 'the files of the repository that notes name' },
];

export const HOME_PATH = 'Home.md';

export function kindOf(path: string): VaultKind {
  if (path === HOME_PATH) return 'home';
  if (path.startsWith(`${REPO_FOLDER}/`)) return 'source';
  if (path.startsWith(`${CODE_FOLDER}/`)) return 'code';
  if (path === 'idea.md') return 'brief';
  for (const { folder, kind } of VAULT_FOLDERS) {
    if (path.startsWith(`${folder}/`)) return kind;
  }
  return 'note';
}

export interface VaultNote {
  path: string;
  /** The file's name without `.md`: what a `[[link]]` names. */
  name: string;
  title: string;
  kind: VaultKind;
  /** From front matter `tags`, and a ticket's labels. */
  tags: string[];
  /** The notes it links to, by path, each once. */
  links: string[];
  /** What it links to that is not in the vault: Obsidian's unresolved links. */
  ghosts: string[];
  /** A ticket's status, or a note's front matter `status`. */
  status?: string;
  /** About how long it is, in words. */
  words: number;
  /**
   * A note the board makes from what it holds, with no file of its own yet: a label, a person
   * or an agent the tickets name. Writing a page at its path makes it a note like any other.
   */
  virtual?: true;
}

export interface NoteFile {
  path: string;
  content: string;
}

export interface Front {
  fields: Record<string, unknown>;
  body: string;
}

/** A note's front matter, when it has some that reads, and its text without it. */
export function frontOf(content: string): Front {
  const split = splitDocument(content);
  if (split === undefined) return { fields: {}, body: content };
  try {
    return { fields: parseYamlMap(split.yaml), body: split.body };
  } catch {
    // A note is free text: front matter that does not read is left as it is.
    return { fields: {}, body: split.body };
  }
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/[,\s]+/).filter((word) => word !== '');
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return [];
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => word !== '').length;
}

/** Where a ticket's fields point, as targets a link resolver understands. */
function ticketTargets(ticket: Ticket): string[] {
  const targets = [
    ...(ticket.epic === undefined ? [] : [ticket.epic]),
    ...(ticket.parent === undefined ? [] : [ticket.parent]),
    ...ticket.depends_on,
    ...ticket.links.relates,
    ...ticket.links.duplicates,
    ...(ticket.sprint === undefined ? [] : [`sprints/${ticket.sprint}`]),
    ...(ticket.release === undefined ? [] : [`releases/${ticket.release}`]),
  ];
  if (ticket.assignee !== undefined) {
    targets.push(
      ticket.assignee.startsWith('agent:')
        ? `agents/${ticket.assignee.slice('agent:'.length)}`
        : `people/${ticket.assignee}`,
    );
  }
  for (const label of ticket.labels) targets.push(`tags/${label}`);
  for (const repo of ticket.repos ?? []) {
    const name = repo.replace(/\/+$/, '').split('/').at(-1) ?? repo;
    targets.push(`repos/${name.replace(/\.git$/, '')}`);
  }
  return targets;
}

export interface VaultInput {
  /** Every Markdown file of the board that is a note, with its text. */
  files: readonly NoteFile[];
  /** The board's tickets, live and archived, by id: read once already, so not parsed again. */
  tickets: ReadonlyMap<string, Ticket>;
  /** The board's ticket key, such as `CLA`, for ids named in passing. */
  key: string;
  /**
   * The people of the board. Given, the labels, people and agents the tickets name become
   * notes even before anyone writes a page for them, so the graph shows what ties tickets.
   */
  people?: readonly string[];
  /** The repository's own documents, read only, each at `@repo/<its path>`. */
  sources?: readonly NoteFile[];
  /** The repository's files that notes name and that are there, from its top. */
  code?: ReadonlySet<string>;
  /** Where the board sits in the repository, `.clara`, for links that leave it. */
  boardDir?: string;
}

/** A name a note can be made for: a label, a person or an agent. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Front matter fields of a note that name other notes or tickets. */
const LINK_FIELDS = ['tickets', 'related', 'epic', 'sprint', 'release', 'supersedes', 'sources'];

/** `[[Phase 1]]`, `"[[Phase 1|the first]]"` or `CLA-4` → `Phase 1` or `CLA-4`. */
function fieldTarget(value: string): string {
  const inner = /^\[\[([^\]|#]+)/.exec(value.trim());
  return (inner === null ? value : (inner[1] as string)).trim();
}

/** The notes the board makes from what its tickets name, where no file is there yet. */
function boardNotes(input: VaultInput, present: ReadonlySet<string>): VaultNote[] {
  const made = new Map<string, VaultNote>();
  const make = (folder: string, name: string, kind: VaultKind, title: string) => {
    if (!NAME.test(name)) return;
    const path = `${folder}/${name}.md`;
    if (present.has(path) || made.has(path)) return;
    made.set(path, {
      path,
      name,
      title,
      kind,
      tags: [],
      links: [],
      ghosts: [],
      words: 0,
      virtual: true,
    });
  };
  for (const person of input.people ?? []) make('people', person, 'person', person);
  for (const ticket of input.tickets.values()) {
    for (const label of ticket.labels) make('tags', label, 'tag', `#${label}`);
    const who = ticket.assignee;
    if (who === undefined) continue;
    if (who.startsWith('agent:')) {
      const name = who.slice('agent:'.length);
      make('agents', name, 'agent', name);
    } else {
      make('people', who, 'person', who);
    }
  }
  return [...made.values()];
}

/** Every note of the vault, by path, with what each links to. */
export function buildVault(input: VaultInput): VaultNote[] {
  const sources = input.sources ?? [];
  const code = input.code ?? new Set<string>();
  const filePaths = new Set(input.files.map((file) => file.path));
  const made = input.people === undefined ? [] : boardNotes(input, filePaths);
  const codeNotes = [...code].map((path) => `${CODE_FOLDER}/${path}`);
  const paths = [
    ...filePaths,
    ...made.map((note) => note.path),
    ...sources.map((file) => file.path),
  ];
  const resolve = linkResolver(paths);
  const present = new Set([...paths, ...codeNotes]);
  const boardDir = input.boardDir ?? '.clara';
  /** Where a path from the top of the repository is in the vault, if it is. */
  const inVault = (repoPath: string): string | undefined => {
    if (repoPath.startsWith(`${boardDir}/`)) {
      const path = repoPath.slice(boardDir.length + 1);
      return present.has(path) ? path : undefined;
    }
    for (const path of [`${REPO_FOLDER}/${repoPath}`, `${CODE_FOLDER}/${repoPath}`]) {
      if (present.has(path)) return path;
    }
    return undefined;
  };
  const notes: VaultNote[] = [...made];
  for (const file of [...input.files, ...sources]) {
    const kind = kindOf(file.path);
    const name = noteName(file.path);
    const ticket = kind === 'ticket' ? input.tickets.get(name) : undefined;
    const { fields, body } = frontOf(file.content);
    const targets: string[] = [];
    let title: string;
    let status: string | undefined;
    let tags: string[];
    if (ticket !== undefined) {
      title = ticket.title;
      status = ticket.status;
      tags = [...ticket.labels];
      targets.push(...ticketTargets(ticket));
    } else {
      const named = typeof fields.title === 'string' ? fields.title.trim() : '';
      title = named !== '' ? [...named].slice(0, 200).join('') : plainTitle(body, name);
      status = typeof fields.status === 'string' ? fields.status : undefined;
      tags = strings(fields.tags);
    }
    const links = new Set<string>();
    const ghosts = new Set<string>();
    const add = (target: string, ghostly: boolean) => {
      const found = resolve(target);
      if (found !== undefined) {
        if (found !== file.path) links.add(found);
      } else if (ghostly) {
        ghosts.add(target);
      }
    };
    const reach = (path: string | undefined) => {
      if (path !== undefined && path !== file.path) links.add(path);
    };
    // A ticket's fields name things that may have no note yet, such as a person: no ghost.
    for (const target of targets) add(target, false);
    if (ticket === undefined) {
      for (const field of LINK_FIELDS) {
        for (const value of strings(fields[field])) add(fieldTarget(value), true);
      }
    }
    for (const link of wikilinks(file.content)) add(link.target, true);
    for (const id of ticketMentions(body, input.key)) {
      if (present.has(`tickets/${id}.md`) || present.has(`archive/${id}.md`)) add(id, false);
    }
    // Where this file sits in the repository, for its relative links and the paths it names.
    const repoPath =
      kind === 'source' ? file.path.slice(REPO_FOLDER.length + 1) : `${boardDir}/${file.path}`;
    for (const href of markdownLinks(body)) {
      const to = joinRepoPath(repoPath, href);
      if (to !== undefined) reach(inVault(to));
    }
    for (const path of codeMentions(body)) {
      reach(inVault(path));
    }
    notes.push({
      path: file.path,
      name,
      title,
      kind,
      tags: [...new Set(tags)],
      links: [...links],
      ghosts: [...ghosts],
      ...(status === undefined ? {} : { status }),
      words: wordCount(body),
    });
  }
  for (const path of codeNotes) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    notes.push({
      path,
      name,
      title: path.slice(CODE_FOLDER.length + 1),
      kind: 'code',
      tags: [],
      links: [],
      ghosts: [],
      words: 0,
    });
  }
  return notes.sort((a, b) => a.path.localeCompare(b.path, 'en'));
}

/** The notes that link to a note, by path. */
export function backlinksOf(notes: readonly VaultNote[], path: string): VaultNote[] {
  return notes.filter((note) => note.links.includes(path));
}

export interface SearchHit {
  path: string;
  title: string;
  kind: VaultKind;
  /** A line of the note around the first word found, as plain text. */
  snippet: string;
  score: number;
}

/**
 * Finds notes by their words. Every word of the query must be in the note's title, name, tags
 * or text; a word in the title counts most. `in:people` keeps to a folder, `kind:decision` to a
 * kind, and `tag:auth` to a tag.
 */
export function searchVault(
  notes: readonly VaultNote[],
  texts: ReadonlyMap<string, string>,
  query: string,
  limit: number,
): SearchHit[] {
  const words: string[] = [];
  let folder: string | undefined;
  let kind: string | undefined;
  let tag: string | undefined;
  for (const word of query
    .toLowerCase()
    .split(/\s+/)
    .filter((part) => part !== '')) {
    if (word.startsWith('in:')) folder = word.slice(3).replace(/\/+$/, '');
    else if (word.startsWith('kind:')) kind = word.slice(5);
    else if (word.startsWith('tag:')) tag = word.slice(4).replace(/^#/, '');
    else words.push(word);
  }
  const hits: SearchHit[] = [];
  for (const note of notes) {
    if (folder !== undefined && !note.path.toLowerCase().startsWith(`${folder}/`)) continue;
    if (kind !== undefined && note.kind !== kind) continue;
    if (tag !== undefined && !note.tags.some((each) => each.toLowerCase() === tag)) continue;
    const text = texts.get(note.path) ?? '';
    const lower = text.toLowerCase();
    const title = note.title.toLowerCase();
    const name = note.name.toLowerCase();
    const tags = note.tags.join(' ').toLowerCase();
    let score = 0;
    let first = -1;
    let every = true;
    for (const word of words) {
      let found = 0;
      if (title.includes(word)) found += 6;
      if (name.includes(word)) found += 4;
      if (tags.includes(word)) found += 3;
      const at = lower.indexOf(word);
      if (at !== -1) {
        found += Math.min(5, lower.split(word).length - 1);
        if (first === -1 || at < first) first = at;
      }
      if (found === 0) {
        every = false;
        break;
      }
      score += found;
    }
    if (!every) continue;
    hits.push({
      path: note.path,
      title: note.title,
      kind: note.kind,
      snippet: snippetAt(text, first),
      score: words.length === 0 ? 1 : score,
    });
  }
  return hits
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path, 'en'))
    .slice(0, Math.max(1, limit));
}

function snippetAt(text: string, at: number): string {
  const { body } = frontOf(text);
  const plain = (at === -1 ? body : text)
    .replace(/\s+/g, ' ')
    .replace(/[#>*_`[\]]+/g, '')
    .trim();
  if (at === -1) return plain.slice(0, 160);
  const flat = text
    .slice(0, at)
    .replace(/\s+/g, ' ')
    .replace(/[#>*_`[\]]+/g, '').length;
  const start = Math.max(0, flat - 60);
  return `${start > 0 ? '…' : ''}${plain.slice(start, start + 160)}${start + 160 < plain.length ? '…' : ''}`;
}
