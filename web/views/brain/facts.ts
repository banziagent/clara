/**
 * The second brain as the page draws it (D-165): the graph of every note, with the project at
 * its centre, the file tree beside it, and where a note's `[[wikilinks]]` go. Pure, so it is
 * tested without a page.
 */
import { linkResolver } from '../../../library/brain/links.js';
import type { VaultKind } from '../../../library/brain/vault.js';
import { formatRoute } from '../../state/router.js';

/** One note as `brain.map` gives it. */
export interface MapNote {
  path: string;
  name: string;
  title: string;
  kind: VaultKind;
  tags: string[];
  links: string[];
  ghosts: string[];
  status?: string;
  words: number;
}

export interface BrainMap {
  project: { name: string; key: string };
  folders: { folder: string; kind: VaultKind; holds: string }[];
  notes: MapNote[];
}

/** The colour groups of the graph, each with one hue, in the order the legend lists them. */
export const GROUPS = [
  { group: 'tickets', label: 'Tickets', about: 'Tickets', kinds: ['ticket'] },
  {
    group: 'planning',
    label: 'Plans',
    about: 'Sprints, releases and phases',
    kinds: ['sprint', 'release', 'phase'],
  },
  { group: 'people', label: 'People', about: 'People and agents', kinds: ['person', 'agent'] },
  {
    group: 'knowledge',
    label: 'Docs',
    about: 'The brief, docs, decisions and playbooks',
    kinds: ['brief', 'doc', 'decision', 'playbook'],
  },
  {
    group: 'talk',
    label: 'Conversations',
    about: 'Conversations and daily notes',
    kinds: ['conversation', 'daily'],
  },
  {
    group: 'other',
    label: 'Other',
    about: 'Home, repositories and loose notes',
    kinds: ['home', 'repo', 'note'],
  },
] as const;
export type Group = (typeof GROUPS)[number]['group'] | 'ghost' | 'project';

export function groupOf(kind: VaultKind): Group {
  for (const entry of GROUPS)
    if ((entry.kinds as readonly string[]).includes(kind)) return entry.group;
  return 'other';
}

/** The project's own node, at the centre. */
export const CENTRE = '@project';

export interface GraphNode {
  id: string;
  label: string;
  group: Group;
  /** The note's path; none for the centre and for a note not written yet. */
  path?: string;
  /** How many lines meet it, which sets its size. */
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface BrainGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

const ghostId = (target: string) => `ghost:${target.toLowerCase()}`;

/** Notes the centre holds on to: those at the top of `.clara`, and the phases of the plan. */
function anchored(note: MapNote): boolean {
  return !note.path.includes('/') || note.kind === 'phase';
}

/**
 * The graph of the vault: a node for each note and for each note linked to but not written
 * yet, one line for each pair that links either way, and the project at the centre, tied to
 * the notes at the top of the vault and the phases.
 */
export function graphOf(
  map: BrainMap,
  show: ReadonlySet<Group> | undefined = undefined,
): BrainGraph {
  const visible = (group: Group) => show === undefined || show.has(group);
  const nodes = new Map<string, GraphNode>();
  nodes.set(CENTRE, { id: CENTRE, label: map.project.name, group: 'project', degree: 0 });
  for (const note of map.notes) {
    const group = groupOf(note.kind);
    if (!visible(group)) continue;
    nodes.set(note.path, { id: note.path, label: note.title, group, path: note.path, degree: 0 });
  }
  const seen = new Set<string>();
  const edges: GraphEdge[] = [];
  const join = (a: string, b: string) => {
    if (a === b || !nodes.has(a) || !nodes.has(b)) return;
    const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ source: a, target: b });
    (nodes.get(a) as GraphNode).degree += 1;
    (nodes.get(b) as GraphNode).degree += 1;
  };
  for (const note of map.notes) {
    if (!nodes.has(note.path)) continue;
    for (const link of note.links) join(note.path, link);
    if (visible('ghost')) {
      for (const target of note.ghosts) {
        const id = ghostId(target);
        if (!nodes.has(id)) nodes.set(id, { id, label: target, group: 'ghost', degree: 0 });
        join(note.path, id);
      }
    }
    if (anchored(note)) join(CENTRE, note.path);
  }
  return { nodes: [...nodes.values()], edges };
}

/** Each node's neighbours, for lighting a node's lines and the notes they reach. */
export function neighbours(graph: BrainGraph): Map<string, Set<string>> {
  const near = new Map<string, Set<string>>(graph.nodes.map((node) => [node.id, new Set()]));
  for (const edge of graph.edges) {
    near.get(edge.source)?.add(edge.target);
    near.get(edge.target)?.add(edge.source);
  }
  return near;
}

/** A folder or a note in the file tree. */
export interface TreeEntry {
  name: string;
  /** The folder's path, `people`, or the note's, `people/ada.md`. */
  path: string;
  note?: MapNote;
  children: TreeEntry[];
}

const byName = (a: TreeEntry, b: TreeEntry) =>
  a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' });

/** The vault as folders and notes, folders first, each by name with numbers in order. */
export function treeOf(notes: readonly MapNote[]): TreeEntry[] {
  const root: TreeEntry = { name: '', path: '', children: [] };
  for (const note of notes) {
    const parts = note.path.split('/');
    let at = root;
    for (const [index, part] of parts.slice(0, -1).entries()) {
      const path = parts.slice(0, index + 1).join('/');
      let folder = at.children.find((child) => child.note === undefined && child.path === path);
      if (folder === undefined) {
        folder = { name: part, path, children: [] };
        at.children.push(folder);
      }
      at = folder;
    }
    at.children.push({ name: note.name, path: note.path, note, children: [] });
  }
  const sort = (entry: TreeEntry) => {
    const folders = entry.children.filter((child) => child.note === undefined).sort(byName);
    const files = entry.children.filter((child) => child.note !== undefined).sort(byName);
    for (const folder of folders) sort(folder);
    entry.children = [...folders, ...files];
  };
  sort(root);
  return root.children;
}

/** The folders above a note, so the tree can open the way to it. */
export function foldersAbove(path: string): string[] {
  const parts = path.split('/').slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}

/** Whether a note answers every word of a filter, by its title, path or tags. */
export function matches(note: MapNote, filter: string): boolean {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = `${note.title} ${note.path} ${note.tags.join(' ')}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

/** The address that opens a note in the brain. */
export function noteHref(path: string): string {
  return formatRoute({ view: 'brain', params: { note: path } });
}

/** Where a new note named by a link is written, when someone follows the link to make it. */
export function newNotePath(target: string): string {
  const clean = target
    .replace(/\\/g, '/')
    .replace(/^\.?\/+/, '')
    .replace(/\.md$/i, '');
  return clean.includes('/') ? `${clean}.md` : `notes/${clean}.md`;
}

/** Where each `[[wikilink]]` of a note goes: the note it names, or a new note of that name. */
export function wikiTargets(paths: readonly string[]): (target: string) => {
  href: string;
  ghost: boolean;
} {
  const resolve = linkResolver(paths);
  return (target) => {
    const found = resolve(target);
    return found === undefined
      ? { href: noteHref(newNotePath(target)), ghost: true }
      : { href: noteHref(found), ghost: false };
  };
}

/** A ticket's id when the note is a ticket's file, which opens in the ticket panel instead. */
export function ticketOf(note: Pick<MapNote, 'kind' | 'name'>): string | undefined {
  return note.kind === 'ticket' ? note.name : undefined;
}

/** A note's front matter as properties to show, and the text under it. */
export function splitFront(text: string): { props: [string, string][]; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (match === null) return { props: [], body: text };
  const props: [string, string][] = [];
  let last: [string, string] | undefined;
  for (const line of (match[1] as string).split(/\r?\n/)) {
    const field = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (field !== null) {
      last = [field[1] as string, (field[2] as string).replace(/^["']|["']$/g, '')];
      props.push(last);
    } else if (last !== undefined && /^\s+-\s+/.test(line)) {
      const item = line.replace(/^\s+-\s+/, '').replace(/^["']|["']$/g, '');
      last[1] = last[1] === '' ? item : `${last[1]}, ${item}`;
    }
  }
  return { props, body: text.slice(match[0].length) };
}

/**
 * A note's text without its first `# heading` when that heading only repeats the title the
 * pane already shows above it, as most notes begin.
 */
export function withoutTitle(body: string, title: string): string {
  const lead = /^\s*#\s+(.+?)\s*#*\s*(?:\r?\n|$)/.exec(body);
  if (lead === null) return body;
  const same = (lead[1] as string).trim().toLowerCase() === title.trim().toLowerCase();
  return same ? body.slice(lead[0].length).replace(/^\s*\n/, '') : body;
}
