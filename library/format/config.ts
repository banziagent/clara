/** `config.json` and `views/<name>.json`: the JSON files of a board. */
import { fail } from '../errors.js';
import {
  CONFIG_KEYS,
  CONFIG_SECTION_KEYS,
  configSchema,
  describeIssues,
  schemaIssues,
  VIEW_KEYS,
  viewSchema,
} from '../model/schemas.js';
import type { Config, View } from '../model/types.js';
import { STATUSES } from '../model/types.js';
import { FORMAT_VERSION } from '../version.js';
import { normalizeText } from './frontmatter.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function readJsonObject(text: string, what: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(normalizeText(text));
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown';
    throw fail(
      'PARSE_ERROR',
      `${what} is not valid JSON: ${reason}`,
      'Fix the syntax. A common cause is a missing or trailing comma.',
    );
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw fail(
      'PARSE_ERROR',
      `${what} must be a JSON object.`,
      'It starts with { and ends with }.',
    );
  }
  return value as Record<string, unknown>;
}

function split(raw: Record<string, unknown>, keys: readonly string[]) {
  const known: Record<string, unknown> = {};
  let extra: Record<string, unknown> | undefined;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (keys.includes(key)) {
      known[key] = raw[key];
    } else {
      extra ??= {};
      extra[key] = raw[key];
    }
  }
  return { known, extra };
}

/** Known keys first, in the given order, then whatever else the object carries. */
function ordered(value: object, keys: readonly string[]): Record<string, unknown> {
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  for (const key of Object.keys(source)) {
    if (!keys.includes(key) && source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

/**
 * Reads `config.json`. A config written by a newer Clara than this one is refused with
 * `UNSUPPORTED_VERSION` before anything else is looked at, because nothing else can be
 * trusted to mean what this version thinks it means.
 */
export function parseConfig(text: string): Config {
  const raw = readJsonObject(text, 'config.json');
  if (typeof raw.version === 'number' && raw.version > FORMAT_VERSION) {
    throw fail(
      'UNSUPPORTED_VERSION',
      `This board uses format version ${raw.version}. This Clara reads up to version ${FORMAT_VERSION}.`,
      'Upgrade Clara, then run the command again.',
    );
  }
  const { known, extra } = split(raw, CONFIG_KEYS);
  const result = configSchema.safeParse(known);
  if (!result.success) {
    throw fail(
      'PARSE_ERROR',
      `config.json is not valid. ${describeIssues(schemaIssues(result.error))}.`,
      'Fix those settings. `clara config` shows every setting and its default.',
    );
  }
  return extra ? { ...result.data, extra } : result.data;
}

/** Writes `config.json` with every section present, in a fixed order. */
export function serializeConfig(config: Config): string {
  const limits: Record<string, number> = {};
  for (const status of STATUSES) {
    const limit = config.wip_limits[status];
    if (limit !== undefined) limits[status] = limit;
  }
  const sections = CONFIG_SECTION_KEYS;
  const out: Record<string, unknown> = {
    version: config.version,
    key: config.key,
    name: config.name,
    people: config.people,
    review: ordered(config.review, sections.review),
    checks: config.checks.map((check) => ordered(check, sections.checks)),
    conductor: ordered(config.conductor, sections.conductor),
    routing: config.routing.map((route) => ordered(route, sections.routing)),
    wip_limits: limits,
    stale_after_minutes: config.stale_after_minutes,
    git: ordered(config.git, sections.git),
    notify: config.notify.map((target) => ordered(target, sections.notify)),
    automations: ordered(config.automations, sections.automations),
    routines: config.routines.map((routine) => ordered(routine, sections.routines)),
  };
  for (const key of Object.keys(config.extra ?? {})) {
    if (!(key in out)) out[key] = config.extra?.[key];
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** `views/<name>.json` */
export function parseView(text: string): View {
  const raw = readJsonObject(text, 'The view file');
  const { known, extra } = split(raw, VIEW_KEYS);
  const result = viewSchema.safeParse(known);
  if (!result.success) {
    throw fail(
      'PARSE_ERROR',
      `The view is not valid. ${describeIssues(schemaIssues(result.error))}.`,
      'A view needs a name and a query, such as {"name": "bugs", "query": "type:bug"}.',
    );
  }
  return extra ? { ...result.data, extra } : result.data;
}

export function serializeView(view: View): string {
  const { extra, ...known } = view;
  const out = ordered(known, VIEW_KEYS);
  for (const key of Object.keys(extra ?? {})) {
    if (!(key in out)) out[key] = extra?.[key];
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}
