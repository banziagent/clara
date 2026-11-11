/**
 * Which playbooks and decisions a ticket's context pack carries (D10). Relevance comes from
 * what the board states: a note that names the ticket, its epic, its parent or a dependency;
 * a label they share; a path the note is about that the ticket or a finished dependency
 * touched. No embeddings and no model call, so the same board always gives the same notes.
 */
import type { Note, Ticket } from '../model/types.js';

/**
 * Whether `path` falls under `pattern`: a file (`src/email.ts`), a folder ending in `/`
 * (`src/email/`), or a pattern where `*` stands for any part of one name and `**` for any
 * number of folders (`src/** /*.test.ts`, written without the space).
 */
export function pathMatches(pattern: string, path: string): boolean {
  if (pattern.endsWith('/')) return path.startsWith(pattern);
  if (!pattern.includes('*')) return path === pattern || path.startsWith(`${pattern}/`);
  let source = '';
  for (let at = 0; at < pattern.length; at += 1) {
    const char = pattern[at] as string;
    if (char === '*' && pattern[at + 1] === '*') {
      // `**/` is any number of folders, none included; a bare `**` is anything at all.
      if (pattern[at + 2] === '/') {
        source += '(?:[^/]*/)*';
        at += 2;
      } else {
        source += '.*';
        at += 1;
      }
    } else if (char === '*') {
      source += '[^/]*';
    } else {
      source += char.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`).test(path);
}

/** What the ticket is, as relevance reads it. */
export interface NoteSubject {
  ticket: Ticket;
  /** The ids of its dependencies. */
  dependencies: readonly string[];
  /** The paths it or a finished dependency touched, as their hand-ins and checks recorded. */
  files: readonly string[];
}

export interface RelevantNote {
  note: Note;
  /** Why it was chosen, in a few words each: `names GEN-12`, `label auth`, `src/email/`. */
  why: string[];
  score: number;
}

// An explicit link says more than a shared label, and a label more than a shared folder.
const WEIGHT = { ticket: 8, epic: 5, dependency: 3, label: 2, file: 2 } as const;
const MOST_LABELS = 3;

/**
 * The accepted notes that bear on the subject, most relevant first: by score, then decisions
 * before playbooks, then the most recently accepted, then by name. Notes that bear on nothing
 * are left out.
 */
export function relevantNotes(notes: readonly Note[], subject: NoteSubject): RelevantNote[] {
  const { ticket } = subject;
  const labels = new Set(ticket.labels.map((label) => label.toLowerCase()));
  const dependencies = new Set(subject.dependencies);
  const found: RelevantNote[] = [];
  for (const note of notes) {
    if (note.status !== 'accepted') continue;
    const why: string[] = [];
    let score = 0;
    const named = new Set(note.tickets);
    if (named.has(ticket.id)) {
      score += WEIGHT.ticket;
      why.push(`names ${ticket.id}`);
    }
    for (const above of [ticket.epic, ticket.parent]) {
      if (above !== undefined && named.has(above)) {
        score += WEIGHT.epic;
        why.push(`names ${above}`);
      }
    }
    for (const id of note.tickets) {
      if (dependencies.has(id)) {
        score += WEIGHT.dependency;
        why.push(`names ${id}`);
      }
    }
    const shared = note.labels.filter((label) => labels.has(label.toLowerCase()));
    for (const label of shared.slice(0, MOST_LABELS)) {
      score += WEIGHT.label;
      why.push(`label ${label}`);
    }
    const pattern = note.files.find((each) =>
      subject.files.some((path) => pathMatches(each, path)),
    );
    if (pattern !== undefined) {
      score += WEIGHT.file;
      why.push(pattern);
    }
    if (score > 0) found.push({ note, why, score });
  }
  return found.sort(
    (a, b) =>
      b.score - a.score ||
      (a.note.kind === b.note.kind ? 0 : a.note.kind === 'decision' ? -1 : 1) ||
      (b.note.accepted ?? '').localeCompare(a.note.accepted ?? '') ||
      a.note.name.localeCompare(b.note.name),
  );
}
