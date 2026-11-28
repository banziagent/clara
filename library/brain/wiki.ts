/**
 * The brain kept as a wiki (D-170), after Karpathy's "LLM wiki": the repository's documents are
 * the sources, read and never written; the notes are the wiki, which people and chats keep; and
 * `index.md` and `log.md` are how a chat finds its way. The index is the catalogue a chat reads
 * first; the log is what was added, when. Lint finds what a wiki left to itself loses: notes
 * nothing links, links to nothing, tickets outside any epic, labels nobody has explained.
 */
import type { Ticket } from '../model/types.js';
import { frontOf, type VaultNote } from './vault.js';

export const INDEX_PATH = 'index.md';
export const LOG_PATH = 'log.md';
const START = '<!-- clara:index -->';
const END = '<!-- /clara:index -->';

/** The kinds of note the index lists: the wiki, not the board's own records or the sources. */
const INDEXED = new Set<VaultNote['kind']>([
  'home',
  'brief',
  'phase',
  'person',
  'conversation',
  'meeting',
  'decision',
  'playbook',
  'repo',
  'daily',
  'doc',
  'note',
  'tag',
]);

/** Headings of the index, in order, each with the kinds under it. */
const SECTIONS: readonly { heading: string; kinds: readonly VaultNote['kind'][] }[] = [
  { heading: 'Project', kinds: ['home', 'brief', 'phase'] },
  { heading: 'People', kinds: ['person'] },
  { heading: 'Decisions', kinds: ['decision'] },
  { heading: 'Playbooks', kinds: ['playbook'] },
  { heading: 'Documents', kinds: ['doc', 'repo'] },
  { heading: 'Labels', kinds: ['tag'] },
  { heading: 'Meetings', kinds: ['meeting'] },
  { heading: 'Conversations', kinds: ['conversation', 'daily'] },
  { heading: 'Notes', kinds: ['note'] },
];

/** Whether the index lists a note: written, of the wiki, and not the index or log itself. */
export function indexed(note: VaultNote): boolean {
  return (
    note.virtual !== true &&
    INDEXED.has(note.kind) &&
    note.path !== INDEX_PATH &&
    note.path !== LOG_PATH
  );
}

/** A note's first sentence, for its line in the index: at most 120 characters, one line. */
export function summaryOf(text: string): string {
  const { body } = frontOf(text);
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith('---') || line.startsWith('<!--')) {
      continue;
    }
    const plain = line
      .replace(/^[-*>]\s+/, '')
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`]/g, '');
    const sentence = /^(.+?[.!?])(\s|$)/.exec(plain)?.[1] ?? plain;
    return sentence.length > 120 ? `${sentence.slice(0, 119)}…` : sentence;
  }
  return '';
}

/** The index's block: a heading for each kind of note, a line for each note. */
export function indexBlock(
  notes: readonly VaultNote[],
  texts: ReadonlyMap<string, string>,
): string {
  const lines = [START];
  const listed = notes.filter(indexed);
  for (const section of SECTIONS) {
    const under = listed
      .filter((note) => section.kinds.includes(note.kind))
      .sort((a, b) => a.path.localeCompare(b.path, 'en'));
    if (under.length === 0) continue;
    lines.push('', `## ${section.heading}`, '');
    for (const note of under) {
      const target = note.path.slice(0, -'.md'.length);
      const link = target === note.title ? `[[${target}]]` : `[[${target}|${note.title}]]`;
      const summary = summaryOf(texts.get(note.path) ?? '');
      lines.push(summary === '' ? `- ${link}` : `- ${link}: ${summary}`);
    }
  }
  if (listed.length === 0) lines.push('', 'Nothing written yet.');
  lines.push('', END);
  return lines.join('\n');
}

/** `index.md` with its block put in, or made new when there is none. */
export function withIndex(current: string | undefined, block: string, name: string): string {
  if (current === undefined || current.trim() === '') {
    return [
      '---',
      'tags: [index]',
      '---',
      `# Index of ${name}`,
      '',
      'Every page of the brain, by kind, with a line on each. A chat reads this first, then the',
      'pages it needs. `clara brain index` writes the part between the markers; anything outside',
      'them is kept.',
      '',
      block,
      '',
    ].join('\n');
  }
  const start = current.indexOf(START);
  const end = current.indexOf(END, start);
  if (start === -1 || end === -1) return `${current.replace(/\s*$/, '')}\n\n${block}\n`;
  return `${current.slice(0, start)}${block}${current.slice(end + END.length)}`;
}

/** The links the index's block lists, as written. */
function indexEntries(text: string): string[] {
  const start = text.indexOf(START);
  const end = text.indexOf(END, start);
  if (start === -1 || end === -1) return [];
  const found: string[] = [];
  for (const match of text.slice(start, end).matchAll(/\[\[([^\]|#]+)/g)) {
    found.push((match[1] as string).trim());
  }
  return found;
}

/** `log.md`, with one more entry: `## [2026-11-26] index | 14 pages`. */
export function withLogEntry(
  current: string | undefined,
  day: string,
  kind: string,
  title: string,
  name: string,
): string {
  const head =
    current === undefined || current.trim() === ''
      ? [
          '---',
          'tags: [log]',
          '---',
          `# Log of ${name}`,
          '',
          'What was added to the brain, and when, newest last. Each entry starts',
          '`## [date] kind | title`, so `grep "^## \\[" log.md | tail -5` lists the latest.',
          '',
        ].join('\n')
      : current.replace(/\s*$/, '\n');
  return `${head}\n## [${day}] ${kind} | ${title.replace(/\s+/g, ' ').trim()}\n`;
}

/** What lint finds, in the order it lists them: what is broken first, then what is missing. */
export const LINT_KINDS = [
  'ghost',
  'index_stale',
  'index_missing',
  'no_epic',
  'decision',
  'tag_page',
  'orphan',
  'source',
] as const;
export type LintKind = (typeof LINT_KINDS)[number];

export interface LintFinding {
  kind: LintKind;
  /** The note, ticket or label it is about. */
  path: string;
  /** What is wrong, in a sentence. */
  note: string;
}

/** How many tickets a label must be on before it deserves a page. */
export const TAG_PAGE_AT = 3;

export interface LintInput {
  notes: readonly VaultNote[];
  /** The board's live tickets: an archived ticket needs no epic. */
  tickets: Iterable<Ticket>;
  /** The text of `index.md`, when there is one. */
  index?: string;
}

/** What a wiki left to itself loses, the most useful first. */
export function lintVault(input: LintInput): LintFinding[] {
  const { notes } = input;
  const byPath = new Map(notes.map((note) => [note.path, note]));
  const linkedFrom = new Map<string, VaultNote[]>();
  for (const note of notes) {
    for (const link of note.links) {
      const list = linkedFrom.get(link);
      if (list === undefined) linkedFrom.set(link, [note]);
      else list.push(note);
    }
  }
  const findings: LintFinding[] = [];
  const written = notes.filter((note) => note.virtual !== true && note.kind !== 'code');

  for (const note of written) {
    for (const ghost of note.ghosts) {
      findings.push({
        kind: 'ghost',
        path: note.path,
        note: `Links to [[${ghost}]], which has no page yet.`,
      });
    }
  }

  const labels = new Map<string, number>();
  for (const ticket of input.tickets) {
    for (const label of ticket.labels) labels.set(label, (labels.get(label) ?? 0) + 1);
    if (ticket.type !== 'epic' && ticket.epic === undefined && ticket.status !== 'done') {
      findings.push({
        kind: 'no_epic',
        path: `tickets/${ticket.id}.md`,
        note: `${ticket.id} is in no epic, so nothing says what it is part of.`,
      });
    }
  }
  for (const [label, count] of [...labels].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) {
    if (count < TAG_PAGE_AT) continue;
    const page = byPath.get(`tags/${label}.md`);
    if (page !== undefined && page.virtual !== true) continue;
    findings.push({
      kind: 'tag_page',
      path: `tags/${label}.md`,
      note: `The label ${label} is on ${count} tickets and has no page saying what it means.`,
    });
  }

  for (const note of written) {
    if (note.kind !== 'decision') continue;
    const fromTicket = (linkedFrom.get(note.path) ?? []).some((from) => from.kind === 'ticket');
    if (!fromTicket) {
      findings.push({
        kind: 'decision',
        path: note.path,
        note: 'No ticket names this decision, so nothing says what it changed.',
      });
    }
  }

  for (const note of written) {
    if (note.kind === 'ticket' || note.path === INDEX_PATH || note.path === LOG_PATH) continue;
    const linked = note.links.length > 0 || (linkedFrom.get(note.path)?.length ?? 0) > 0;
    if (linked) continue;
    if (note.kind === 'source') {
      findings.push({
        kind: 'source',
        path: note.path,
        note: 'No page or ticket links this document of the repository.',
      });
    } else {
      findings.push({
        kind: 'orphan',
        path: note.path,
        note: 'Nothing links here, and it links nowhere.',
      });
    }
  }

  if (input.index !== undefined) {
    const entries = indexEntries(input.index);
    const named = new Set(entries.map((entry) => entry.toLowerCase()));
    for (const note of notes.filter(indexed)) {
      const target = note.path.slice(0, -'.md'.length).toLowerCase();
      if (!named.has(target)) {
        findings.push({
          kind: 'index_missing',
          path: note.path,
          note: 'The index does not list this page. Run `clara brain index`.',
        });
      }
    }
    for (const entry of entries) {
      const found = byPath.get(`${entry}.md`) ?? byPath.get(entry);
      if (found === undefined || found.virtual === true) {
        findings.push({
          kind: 'index_stale',
          path: INDEX_PATH,
          note: `The index lists [[${entry}]], which is not there any more.`,
        });
      }
    }
  }

  const order = new Map(LINT_KINDS.map((kind, index) => [kind, index]));
  return findings.sort(
    (a, b) =>
      (order.get(a.kind) as number) - (order.get(b.kind) as number) ||
      a.path.localeCompare(b.path, 'en'),
  );
}
