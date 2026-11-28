/**
 * The kinds of note the Brain page starts from its New menu: where each is filed and the text
 * it opens with, so a meeting, a decision or a person reads the same whoever wrote it. A meeting
 * is filed the way `brain.capture` files one, under `meetings/<date>-<name>.md`.
 */
import { slugify } from '../../../library/model/ids.js';

export type Template = 'note' | 'meeting' | 'decision' | 'person' | 'phase';

export const TEMPLATES: readonly { kind: Template; label: string; about: string }[] = [
  { kind: 'note', label: 'Note', about: 'Anything worth keeping, in notes/.' },
  { kind: 'meeting', label: 'Meeting', about: 'Who was there, what was said and decided.' },
  { kind: 'decision', label: 'Decision', about: 'A choice made, the options, and why.' },
  { kind: 'person', label: 'Person', about: 'Who someone is and what they own.' },
  { kind: 'phase', label: 'Phase', about: 'A stage of the plan and the tickets in it.' },
];

const FOLDER: Record<Template, string> = {
  note: 'notes',
  meeting: 'meetings',
  decision: 'docs/decisions',
  person: 'people',
  phase: 'phases',
};

/** Where a new note of this kind and name is filed, or undefined for a name with no letters. */
export function templatePath(kind: Template, name: string, day: string): string | undefined {
  const slug = slugify(name, 60);
  if (slug === '') return undefined;
  return `${FOLDER[kind]}/${kind === 'meeting' ? `${day}-` : ''}${slug}.md`;
}

/** The text a new note of this kind opens with. */
export function templateText(kind: Template, name: string, day: string): string {
  const title = name.trim();
  const front = (type: string, extra: string[] = []) =>
    ['---', `title: ${JSON.stringify(title)}`, `type: ${type}`, ...extra, '---'].join('\n');
  switch (kind) {
    case 'note':
      return `# ${title}\n\n`;
    case 'meeting':
      return `${front('meeting', [`date: ${day}`, 'tags: ["meeting"]'])}
# ${title}

## Who was there

## What was said

## Decided

## To do
`;
    case 'decision':
      return `${front('decision', [`date: ${day}`, 'status: accepted'])}
# ${title}

## Context

## Options

## Decision

## Why
`;
    case 'person':
      return `${front('person', ['role: ""'])}
# ${title}

## Role

## Owns

## Ask them about
`;
    case 'phase':
      return `${front('phase')}
# ${title}

## Goal

## Tickets

## Done when
`;
  }
}

/** A note's path as it is typed to rename it: without its `.md`. */
export function bareNotePath(path: string): string {
  return path.replace(/\.md$/i, '');
}
