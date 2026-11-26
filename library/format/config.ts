/** `config.json` and `views/<name>.json`: the JSON files of a board. */
import { z } from 'zod';
import { closest, fail } from '../errors.js';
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
import { PROTOTYPE_KEYS } from '../model/values.js';
import { FORMAT_VERSION } from '../version.js';
import { normalizeText } from './frontmatter.js';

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
    if (PROTOTYPE_KEYS.has(key)) continue;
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
    router: ordered(config.router, sections.router),
    wip_limits: limits,
    stale_after_minutes: config.stale_after_minutes,
    git: ordered(config.git, sections.git),
    notify: config.notify.map((target) => ordered(target, sections.notify)),
    automations: ordered(config.automations, sections.automations),
    routines: config.routines.map((routine) => ordered(routine, sections.routines)),
    ...(config.brain === undefined ? {} : { brain: ordered(config.brain, sections.brain) }),
  };
  for (const key of Object.keys(config.extra ?? {})) {
    if (!(key in out)) out[key] = config.extra?.[key];
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}

// -----------------------------------------------------------------------------------------
// Setting names
// -----------------------------------------------------------------------------------------

/**
 * What a setting's dotted name can go on with after `schema`: the keys of an object or of a
 * record with named keys, any index of a list, or nothing past a single value. Read from the
 * schema itself, so a setting added there is known here.
 */
type Step = { keys: ReadonlyMap<string, z.ZodType> } | { item: z.ZodType } | undefined;

function stepInto(schema: z.ZodType): Step {
  let inner: z.ZodType = schema;
  while (
    inner instanceof z.ZodDefault ||
    inner instanceof z.ZodPrefault ||
    inner instanceof z.ZodOptional ||
    inner instanceof z.ZodNullable
  ) {
    inner = inner.unwrap() as z.ZodType;
  }
  if (inner instanceof z.ZodObject) return { keys: new Map(Object.entries(inner.shape)) };
  if (inner instanceof z.ZodRecord && inner.keyType instanceof z.ZodEnum) {
    const value = inner.valueType as z.ZodType;
    return { keys: new Map(inner.keyType.options.map((key) => [String(key), value])) };
  }
  if (inner instanceof z.ZodArray) return { item: inner.element as z.ZodType };
  return undefined;
}

/** A setting name, or a part of one, that this Clara does not know. */
export interface UnknownSetting {
  /** The dotted name up to and including the part that is not known, such as `revew`. */
  name: string;
  /** The whole name with each unknown part swapped for its nearest setting, if there is one. */
  meant?: string;
  /** Set when the unknown part stands where a list needs an item's number. */
  list?: string;
}

/** The first unknown part of `parts`, with what it could have been, or undefined. */
function firstUnknown(
  parts: readonly string[],
): { at: number; choices: readonly string[]; list: boolean } | undefined {
  let schema: z.ZodType = configSchema;
  for (const [at, part] of parts.entries()) {
    const step = stepInto(schema);
    // Past a single value: the schema refuses it, with a clearer message than this could.
    if (step === undefined) return undefined;
    if ('item' in step) {
      if (!/^(?:0|[1-9]\d{0,3})$/.test(part)) return { at, choices: [], list: true };
      schema = step.item;
      continue;
    }
    const child = step.keys.get(part);
    if (child === undefined) return { at, choices: [...step.keys.keys()], list: false };
    schema = child;
  }
  return undefined;
}

/**
 * Whether a setting's dotted name, such as `review.mode`, `checks.0.run` or
 * `wip_limits.in_progress`, is one this Clara knows; when it is not, which part is unknown and
 * what was likely meant. `revew.mode` and `stale_after_minute` are typos of real settings.
 */
export function unknownSetting(parts: readonly string[]): UnknownSetting | undefined {
  const found = firstUnknown(parts);
  if (found === undefined) return undefined;
  const name = parts.slice(0, found.at + 1).join('.');
  if (found.list) return { name, list: parts.slice(0, found.at).join('.') };
  // Mend each unknown part in turn, so `revew.mod` becomes `review.mode`.
  const mended = [...parts];
  let next: typeof found | undefined = found;
  for (let round = 0; next !== undefined && round < mended.length; round++) {
    const near = next.list ? undefined : closest(mended[next.at] as string, next.choices);
    if (near === undefined) return { name };
    mended[next.at] = near;
    next = firstUnknown(mended);
  }
  return next === undefined ? { name, meant: mended.join('.') } : { name };
}

/**
 * The dotted names of the keys in `config.json` that this Clara does not know, in the order
 * of the file. They survive every rewrite, since a newer Clara may have written them, and
 * nothing reads them; a typo among them does nothing, which is why doctor names them.
 */
export function unknownSettings(config: Config): UnknownSetting[] {
  const found: UnknownSetting[] = [];
  const walk = (value: unknown, schema: z.ZodType, path: readonly string[]) => {
    const step = stepInto(schema);
    if (step === undefined || value === null || typeof value !== 'object') return;
    if ('item' in step) {
      if (Array.isArray(value)) {
        for (const [index, item] of value.entries()) walk(item, step.item, [...path, `${index}`]);
      }
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      const known = step.keys.get(key);
      if (known !== undefined) walk(child, known, [...path, key]);
      else found.push(unknownSetting([...path, key]) as UnknownSetting);
    }
  };
  walk(JSON.parse(serializeConfig(config)), configSchema, []);
  return found;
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
