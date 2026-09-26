/**
 * Ids, names and actors. Everything a user or an agent types that later becomes part of a
 * file path is validated here, so no input can reach outside the board (D15).
 */
import { fail } from '../errors.js';
import type { Actor } from './types.js';

const KEY = /^[A-Z][A-Z0-9]{1,7}$/;
const TICKET_ID = /^([A-Z][A-Z0-9]{1,7})-([1-9][0-9]{0,8})$/;
const SPRINT_ID = /^S([1-9][0-9]{0,5})$/;
/** File-name safe, no dots at either end, no path separators. */
const SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/;
const AGENT_NAME = /^[a-z0-9](?:[a-z0-9._-]{0,38}[a-z0-9])?$/;
/** People are mentioned as `@name`, so a name has no spaces. Letters of any script are fine. */
const PERSON_NAME = /^[\p{L}\p{N}](?:[\p{L}\p{N}._-]{0,38}[\p{L}\p{N}])?$/u;
/** Names Windows refuses as files, whatever the extension. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

export function isValidKey(key: string): boolean {
  return KEY.test(key);
}

export function assertKey(key: string): string {
  if (isValidKey(key)) return key;
  throw fail(
    'INVALID_INPUT',
    `"${key}" is not a valid project key.`,
    'Use 2 to 8 capital letters or digits, starting with a letter, such as GEN.',
  );
}

export function isTicketId(id: string): boolean {
  return TICKET_ID.test(id);
}

/** `GEN-12` -> `{ key: 'GEN', number: 12 }`, or undefined when it is not a ticket id. */
export function splitTicketId(id: string): { key: string; number: number } | undefined {
  const match = TICKET_ID.exec(id);
  if (!match) return undefined;
  return { key: match[1] as string, number: Number(match[2]) };
}

export function ticketNumber(id: string): number {
  return splitTicketId(id)?.number ?? 0;
}

export function ticketId(key: string, number: number): string {
  return `${key}-${number}`;
}

/**
 * Accepts `12`, `gen-12` and `GEN-12` and returns the canonical id (D4). The key must be
 * the board's own key: one board holds one project.
 */
export function normalizeTicketId(input: string, key: string): string {
  const text = input.trim();
  const bare = /^#?([1-9][0-9]{0,8})$/.exec(text);
  if (bare) return ticketId(key, Number(bare[1]));
  const upper = text.toUpperCase();
  const parts = splitTicketId(upper);
  if (parts && parts.key === key) return upper;
  if (parts) {
    throw fail(
      'INVALID_ID',
      `"${input}" belongs to project ${parts.key}, but this board is ${key}.`,
      `Ticket ids here look like ${key}-12. A bare number such as 12 also works.`,
    );
  }
  throw fail(
    'INVALID_ID',
    `"${input}" is not a ticket id.`,
    `Ticket ids look like ${key}-12. A bare number such as 12 also works.`,
  );
}

export function isSprintId(id: string): boolean {
  return SPRINT_ID.test(id);
}

export function sprintNumber(id: string): number {
  const match = SPRINT_ID.exec(id);
  return match ? Number(match[1]) : 0;
}

/** Accepts `3`, `s3` and `S3`. */
export function normalizeSprintId(input: string): string {
  const text = input.trim().toUpperCase();
  if (/^[1-9][0-9]{0,5}$/.test(text)) return `S${text}`;
  if (isSprintId(text)) return text;
  throw fail(
    'INVALID_ID',
    `"${input}" is not a sprint id.`,
    'Sprint ids look like S3. Run `clara sprint list` to see them.',
  );
}

export function isSlug(name: string): boolean {
  return SLUG.test(name) && !name.includes('..') && !DEVICE.test(name.split('.')[0] as string);
}

/** Validates a name that becomes a file name: a release, a view, a playbook, an attachment. */
export function assertSlug(name: string, what: string): string {
  if (isSlug(name)) return name;
  throw fail(
    'INVALID_INPUT',
    `"${name}" is not a valid ${what} name.`,
    'Use letters, digits, dots, dashes and underscores, starting and ending with a letter or digit.',
  );
}

export function isAgentName(name: string): boolean {
  return AGENT_NAME.test(name) && !name.includes('..') && !DEVICE.test(name);
}

export function isPersonName(name: string): boolean {
  return PERSON_NAME.test(name) && name !== 'system' && name !== 'agent';
}

/** The string form of an actor: `sherwin`, `agent:claude` or `system`. */
export function formatActor(actor: Actor): string {
  if (actor.kind === 'agent') return `agent:${actor.name}`;
  if (actor.kind === 'system') return 'system';
  return actor.name;
}

export const SYSTEM: Actor = { kind: 'system', name: 'system' };

/** Reads `sherwin`, `agent:claude` or `system`, or undefined when the text is none of them. */
export function tryParseActor(text: string): Actor | undefined {
  const value = text.trim();
  if (value === 'system') return SYSTEM;
  if (value.startsWith('agent:')) {
    const name = value.slice(6);
    return isAgentName(name) ? { kind: 'agent', name } : undefined;
  }
  const name = value.startsWith('@') ? value.slice(1) : value;
  return isPersonName(name) ? { kind: 'person', name } : undefined;
}

export function parseActor(text: string): Actor {
  const actor = tryParseActor(text);
  if (actor) return actor;
  throw fail(
    'INVALID_INPUT',
    `"${text}" is not a valid actor.`,
    'Use a person\'s name without spaces, such as "sherwin", or "agent:<name>" such as "agent:claude".',
  );
}

export function isAgentActor(text: string | undefined): boolean {
  return text?.startsWith('agent:') ?? false;
}

/** The slug used in branch names: `Add email sign-in!` -> `add-email-sign-in`. */
export function slugify(text: string, max = 40): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.slice(0, max).replace(/-+$/, '');
}
