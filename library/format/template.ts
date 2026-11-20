/** `templates/<name>.md`: a ticket template, read and written. */
import { fail } from '../errors.js';
import { TEMPLATE_KEYS, TICKET_ONLY_KEYS, templateFrontSchema } from '../model/schemas.js';
import type { TicketTemplate } from '../model/types.js';
import { unique } from '../model/values.js';
import {
  frontEntries,
  normalizeText,
  readFront,
  splitDocument,
  writeDocument,
} from './frontmatter.js';

/**
 * Reads a ticket template. A file with no front matter is a body and nothing else, as a person
 * might write one by hand. Throws `PARSE_ERROR` saying which fields are wrong, and refuses a key
 * that only one ticket can have, such as `id` or `status`, rather than keep it as an unknown key
 * that would look as if it worked.
 */
export function parseTemplate(text: string, name: string): TicketTemplate {
  if (splitDocument(text) === undefined) {
    return { name, labels: [], body: normalizeText(text).trim() };
  }
  const { front, extra, body } = readFront(text, templateFrontSchema, {
    what: 'ticket template',
    keys: TEMPLATE_KEYS,
  });
  const refused = Object.keys(extra ?? {}).filter((key) => TICKET_ONLY_KEYS.includes(key));
  if (refused.length > 0) {
    throw fail(
      'PARSE_ERROR',
      `A ticket template cannot set ${refused.join(', ')}: each ticket has its own.`,
      `Remove ${refused.length === 1 ? 'that key' : 'those keys'}. A template sets ${TEMPLATE_KEYS.join(', ')} and the body.`,
    );
  }
  const template: TicketTemplate = { name, labels: unique(front.labels), body };
  if (front.type !== undefined) template.type = front.type;
  if (front.priority !== undefined) template.priority = front.priority;
  if (front.points !== undefined) template.points = front.points;
  if (front.epic !== undefined) template.epic = front.epic;
  if (front.release !== undefined) template.release = front.release;
  if (extra) template.extra = extra;
  return template;
}

/** Writes a ticket template: fixed key order, an empty list and unset fields left out. */
export function serializeTemplate(template: TicketTemplate): string {
  const front: Record<string, unknown> = {
    ...template,
    labels: template.labels.length > 0 ? template.labels : undefined,
  };
  return writeDocument(frontEntries(TEMPLATE_KEYS, front, template.extra), template.body);
}
