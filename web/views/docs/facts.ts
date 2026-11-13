/**
 * What the docs view knows without drawing anything (SPEC D7, "Docs"; D10): which doc the
 * address names, how the list is grouped, and what a note's links mean for the agents it
 * reaches. Kept apart from the view so each is tested alone.
 */
import type { NoteSummary, PageSummary } from '../../../library/ops/knowledge.js';

export type DocKind = 'playbook' | 'decision' | 'page';

export interface DocRef {
  kind: DocKind;
  name: string;
}

const KINDS: readonly string[] = ['playbook', 'decision', 'page'];
/** A name as Clara writes a file for one (library/model/ids.ts, SLUG), without the device names. */
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/;

/**
 * The doc `?doc=` names, as `playbook/send-email`, `decision/money-is-cents` or
 * `page/conventions`; nothing when it names no doc Clara could hold. The server checks the
 * name again before reading anything.
 */
export function parseDoc(value: string | undefined): DocRef | undefined {
  if (value === undefined) return undefined;
  const slash = value.indexOf('/');
  if (slash === -1) return undefined;
  const kind = value.slice(0, slash);
  const name = value.slice(slash + 1);
  if (!KINDS.includes(kind) || !NAME.test(name) || name.includes('..')) return undefined;
  return { kind: kind as DocKind, name };
}

export function docParam(ref: DocRef): string {
  return `${ref.kind}/${ref.name}`;
}

export const KIND_WORDS: Readonly<Record<DocKind, string>> = {
  playbook: 'Playbook',
  decision: 'Decision',
  page: 'Page',
};

export interface DocGroups {
  /** Drafts an agent or a person proposed, the longest waiting first, so none is forgotten. */
  drafts: NoteSummary[];
  playbooks: NoteSummary[];
  decisions: NoteSummary[];
  /** The conventions first, then the rest by name, as `knowledge.pages` gives them. */
  pages: PageSummary[];
}

const byTitle = (a: NoteSummary, b: NoteSummary) =>
  a.title.localeCompare(b.title, 'en', { sensitivity: 'base', numeric: true }) ||
  a.name.localeCompare(b.name);

export function groupDocs(notes: readonly NoteSummary[], pages: readonly PageSummary[]): DocGroups {
  const accepted = notes.filter((note) => note.status === 'accepted');
  return {
    drafts: notes
      .filter((note) => note.status === 'draft')
      .sort(
        (a, b) =>
          (a.created ?? '').localeCompare(b.created ?? '') ||
          a.kind.localeCompare(b.kind) ||
          a.name.localeCompare(b.name),
      ),
    playbooks: accepted.filter((note) => note.kind === 'playbook').sort(byTitle),
    decisions: accepted.filter((note) => note.kind === 'decision').sort(byTitle),
    pages: [...pages],
  };
}

/** True when nothing at all is kept: no note of either kind and no page. */
export function noDocs(groups: DocGroups): boolean {
  return (
    groups.drafts.length +
      groups.playbooks.length +
      groups.decisions.length +
      groups.pages.length ===
    0
  );
}

/**
 * The sentence before the list of work a note reaches. It follows library/context/notes.ts: a
 * person's accepted note goes to the agents whose ticket it names, whose ticket sits under or
 * waits for one it names, whose ticket shares a label, or whose work touched a path it names.
 */
export function reachLead(note: Pick<NoteSummary, 'status' | 'tickets' | 'labels' | 'files'>) {
  const names = note.tickets.length + note.labels.length + note.files.length > 0;
  if (note.status === 'draft') {
    return names
      ? 'Once accepted, it goes to the agents working on:'
      : 'It names no ticket, label or path, so even accepted it would reach no agent.';
  }
  return names
    ? 'It goes to the agents working on:'
    : 'It names no ticket, label or path, so it reaches no agent.';
}
