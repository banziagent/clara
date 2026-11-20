/**
 * Ticket templates (D14): Markdown files in `.clara/templates` that a new ticket starts from,
 * such as a bug report with its steps to reproduce. They are read through the storage, so a
 * board on disk, in memory or on GitHub has the same templates, and they are written by hand or
 * by `clara init --template`; nothing here changes them.
 */
import { z } from 'zod';
import { closest, fail, isClaraError } from '../errors.js';
import { nameIn, TEMPLATES_DIR, templatePath } from '../format/paths.js';
import { parseTemplate } from '../format/template.js';
import { slugSchema } from '../model/schemas.js';
import type { TicketTemplate } from '../model/types.js';
import { PRIORITIES, TICKET_TYPES } from '../model/types.js';
import { defineOperation } from './define.js';
import type { Transaction } from './tx.js';

/** A template's name as an input: a plain file name, so it can never reach outside the folder. */
export const templateIn = slugSchema;

export const templateOut = z.object({
  name: z.string(),
  /** Where it is, inside `.clara`. */
  path: z.string(),
  type: z.enum(TICKET_TYPES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  points: z.number().optional(),
  labels: z.array(z.string()),
  epic: z.string().optional(),
  release: z.string().optional(),
  body: z.string(),
});
export type TemplateOut = z.output<typeof templateOut>;

function templateOutOf(template: TicketTemplate): TemplateOut {
  const { extra: _extra, ...rest } = template;
  return { ...rest, path: templatePath(template.name) };
}

/** The names of the templates on the board, sorted. A file not named as a slug is not one. */
async function templateNames(tx: Transaction): Promise<string[]> {
  const names: string[] = [];
  for (const entry of await tx.storage.list(TEMPLATES_DIR)) {
    const name = nameIn(entry.path, TEMPLATES_DIR, '.md');
    if (name !== undefined && slugSchema.safeParse(name).success) names.push(name);
  }
  return names.sort();
}

/** Every template on the board, by name. A file that cannot be read is left out with a warning. */
export async function readTemplates(tx: Transaction): Promise<TicketTemplate[]> {
  const templates: TicketTemplate[] = [];
  for (const name of await templateNames(tx)) {
    const path = templatePath(name);
    const file = await tx.storage.read(path);
    if (file === null) continue;
    try {
      templates.push(parseTemplate(file.content, name));
    } catch (error) {
      if (!isClaraError(error)) throw error;
      tx.warn(`${path} cannot be read, so it is left out: ${error.message}`);
    }
  }
  return templates;
}

/** One template, by a name already checked as a slug. Says which ones there are when it is missing. */
export async function readTemplate(tx: Transaction, name: string): Promise<TicketTemplate> {
  const path = templatePath(name);
  const file = await tx.storage.read(path);
  if (file === null) {
    const names = await templateNames(tx);
    const near = closest(name, names);
    const list =
      names.length === 0
        ? `The board has none yet: add one as .clara/${path}, or start a board with \`clara init --template\`.`
        : `\`clara templates\` lists them: ${names.join(', ')}.`;
    throw fail(
      'NOT_FOUND',
      `There is no ticket template called ${name}.`,
      near ? `Did you mean ${near}? ${list}` : list,
      { template: name },
    );
  }
  try {
    return parseTemplate(file.content, name);
  } catch (error) {
    if (!isClaraError(error)) throw error;
    throw fail('PARSE_ERROR', `.clara/${path} cannot be read. ${error.message}`, error.hint, {
      template: name,
    });
  }
}

export const templateList = defineOperation({
  name: 'template.list',
  title: 'List ticket templates',
  description:
    'The ticket templates in `.clara/templates`, by name: the type, priority, points, labels, epic and release a ticket made from each starts with, and its body. `ticket.create` takes one by name.',
  input: z.strictObject({}),
  output: z.object({ templates: z.array(templateOut) }),
  callers: ['person', 'agent'],
  doors: ['cli', 'rest', 'sdk'],
  readOnly: true,
  async run(tx) {
    return { templates: (await readTemplates(tx)).map(templateOutOf) };
  },
});
