/**
 * Validation for everything Clara reads from a file. The public types are the hand-written
 * interfaces in `types.ts`; the schemas here are checked at compile time to produce exactly
 * those shapes, so the two cannot drift (DECISIONS D-018). The JSON Schemas Clara publishes
 * are generated from these same objects.
 *
 * Reading is lenient where a person might reasonably leave something out (a missing type is
 * a task, a missing list is empty). Writing is always complete and in a fixed order.
 */
import { z } from 'zod';
import { ULID } from '../env.js';
import { isAgentName, isPersonName, isSlug, tryParseActor } from './ids.js';
import type {
  AgentProfile,
  Config,
  Event,
  Release,
  Sprint,
  Ticket,
  TicketLinks,
  View,
} from './types.js';
import {
  NOTIFY_FORMATS,
  ON_APPROVE,
  PERMISSION_PROFILES,
  PRIORITIES,
  RELEASE_STATUSES,
  REVIEW_MODES,
  RUNTIMES,
  SPRINT_STATUSES,
  STATUSES,
  TICKET_TYPES,
} from './types.js';
import {
  isBranchName,
  isDate,
  isLabel,
  isPullRequest,
  isSingleLine,
  isTimestamp,
} from './values.js';

// ---------------------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------------------

export const ticketIdSchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9]{1,7}-[1-9][0-9]{0,8}$/, 'must be a ticket id such as GEN-12');

export const sprintIdSchema = z
  .string()
  .regex(/^S[1-9][0-9]{0,5}$/, 'must be a sprint id such as S3');

export const slugSchema = z
  .string()
  .refine(isSlug, 'must use letters, digits, dots, dashes and underscores only');

export const agentNameSchema = z
  .string()
  .refine(
    isAgentName,
    'must be an agent name: lower-case letters, digits, dots, dashes and underscores',
  );

export const personNameSchema = z
  .string()
  .refine(isPersonName, "must be a person's name with no spaces, such as sherwin");

export const timestampSchema = z
  .string()
  .refine(isTimestamp, 'must be a date and time with a zone, such as 2026-11-16T18:02:11Z');

export const dateSchema = z.string().refine(isDate, 'must be a date such as 2026-12-01');

/** A person's name or `agent:<name>`. Never `system`, which only automation uses. */
export const assigneeSchema = z.string().refine((value) => {
  const actor = tryParseActor(value);
  return (
    actor !== undefined &&
    actor.kind !== 'system' &&
    !value.startsWith('@') &&
    value === value.trim()
  );
}, 'must be a person\'s name or "agent:<name>"');

export const titleSchema = z
  .string()
  .min(1, 'must not be empty')
  .max(200, 'must be at most 200 characters')
  .refine(isSingleLine, 'must be a single line with no space at either end');

export const labelSchema = z
  .string()
  .refine(isLabel, 'must be 1 to 49 letters, digits, spaces or . _ / + # : - and no comma');

export const pointsSchema = z
  .number()
  .min(0, 'must not be negative')
  .max(1000, 'must be at most 1000');

/** See `rules/rank.ts`. The empty rank sorts first; ties fall back to the ticket number. */
export const rankSchema = z.string().regex(/^[0-9a-z]{0,64}$/, 'must be a rank string');

export const branchSchema = z.string().refine(isBranchName, 'must be a plain git branch name');

export const pullRequestSchema = z
  .string()
  .refine(isPullRequest, 'must be a pull request number or its https address');

/** Free text kept in front matter: a blocker's reason, a sprint goal. */
export const noteSchema = z.string().max(4000, 'must be at most 4000 characters');

// ---------------------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------------------

const linksShape = {
  relates: z.array(ticketIdSchema).default([]),
  duplicates: z.array(ticketIdSchema).default([]),
};

const ticketShape = {
  id: ticketIdSchema,
  title: titleSchema,
  type: z.enum(TICKET_TYPES).default('task'),
  status: z.enum(STATUSES).default('backlog'),
  priority: z.enum(PRIORITIES).default('p2'),
  points: pointsSchema.optional(),
  assignee: assigneeSchema.optional(),
  labels: z.array(labelSchema).default([]),
  epic: ticketIdSchema.optional(),
  parent: ticketIdSchema.optional(),
  sprint: sprintIdSchema.optional(),
  release: slugSchema.optional(),
  depends_on: z.array(ticketIdSchema).default([]),
  links: z.object(linksShape).prefault({}),
  due: dateSchema.optional(),
  rank: rankSchema.default(''),
  branch: branchSchema.optional(),
  pr: pullRequestSchema.optional(),
  blocked_reason: noteSchema.optional(),
  blocked_question: noteSchema.optional(),
  created: timestampSchema,
  updated: timestampSchema.optional(),
  started: timestampSchema.optional(),
  completed: timestampSchema.optional(),
};

/** The front matter of a ticket file. */
export const ticketFrontSchema = z.object(ticketShape);

/** What the schema yields: a ticket without its body, where `updated` may still be missing. */
export type TicketFront = Omit<Ticket, 'body' | 'extra' | 'updated'> & { updated?: string };

// ---------------------------------------------------------------------------------------
// Sprints, releases, agents, views
// ---------------------------------------------------------------------------------------

const sprintShape = {
  id: sprintIdSchema,
  name: titleSchema,
  goal: noteSchema.optional(),
  status: z.enum(SPRINT_STATUSES).default('planned'),
  start: dateSchema.optional(),
  end: dateSchema.optional(),
  started: timestampSchema.optional(),
  closed: timestampSchema.optional(),
  commitment: z.object({ tickets: z.array(ticketIdSchema), points: z.number().min(0) }).optional(),
  result: z
    .object({
      done: z.array(ticketIdSchema),
      points: z.number().min(0),
      returned: z.array(ticketIdSchema),
    })
    .optional(),
  created: timestampSchema,
};

export const sprintFrontSchema = z.object(sprintShape);
export type SprintFront = Omit<Sprint, 'body' | 'extra'>;

const releaseShape = {
  id: slugSchema,
  name: titleSchema.optional(),
  status: z.enum(RELEASE_STATUSES).default('planned'),
  date: dateSchema.optional(),
  released: timestampSchema.optional(),
  created: timestampSchema,
};

export const releaseFrontSchema = z.object(releaseShape);
export type ReleaseFront = Omit<Release, 'body' | 'extra'>;

const agentShape = {
  name: agentNameSchema,
  adapter: slugSchema,
  model: z.string().min(1).max(100).nullable().default(null),
  runtime: z.enum(RUNTIMES).default('local'),
  max_parallel: z.number().int().min(1).max(32).default(1),
  permissions: z.enum(PERMISSION_PROFILES).default('guarded'),
};

export const agentFrontSchema = z.object(agentShape);
export type AgentFront = Omit<AgentProfile, 'body' | 'extra'>;

const viewShape = {
  name: slugSchema,
  query: z.string().max(2000),
  layout: z.enum(['board', 'list']).default('board'),
  group_by: z.enum(['epic', 'assignee', 'priority']).optional(),
};

export const viewSchema = z.object(viewShape);
export type ViewFront = Omit<View, 'extra'>;

// ---------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------

const eventShape = {
  v: z.literal(1),
  id: z.string().regex(ULID, 'must be a ULID'),
  ts: timestampSchema,
  actor: z
    .string()
    .refine((value) => tryParseActor(value) !== undefined && !value.startsWith('@'), {
      message: 'must be a person\'s name, "agent:<name>" or "system"',
    }),
  kind: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, 'must be a lower-case word'),
  ticket: ticketIdSchema.optional(),
  data: z.record(z.string(), z.unknown()).optional(),
};

/** One line of the activity log. Unknown kinds are accepted: newer versions add kinds. */
export const eventSchema = z.object(eventShape);

// ---------------------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------------------

const checkShape = {
  name: slugSchema,
  run: z.string().min(1, 'must not be empty').max(2000),
  timeout_s: z.number().int().min(1).max(86_400).default(600),
};

/** A command that must pass before work is reviewed: `{ name: 'test', run: 'npm test' }`. */
export const checkSchema = z.strictObject(checkShape);

const routeShape = {
  when: z.string().max(2000).optional(),
  agent: agentNameSchema,
  model: z.string().min(1).max(100).optional(),
};

const notifyShape = {
  on: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, 'must be an event name')).min(1),
  webhook: z
    .string()
    .regex(
      /^(?:env:[A-Za-z_][A-Za-z0-9_]*|https?:\/\/[^\s<>"'`\\]{1,2000})$/,
      'must be a web address, or env:NAME to read it from the environment',
    ),
  format: z.enum(NOTIFY_FORMATS).default('json'),
};

const routineShape = {
  name: slugSchema,
  every: z
    .string()
    .regex(
      /^(?:daily|weekly:(?:mon|tue|wed|thu|fri|sat|sun)|monthly:(?:[1-9]|1[0-9]|2[0-8]))$/,
      'must be daily, weekly:<day> such as weekly:mon, or monthly:<1 to 28>',
    ),
  title: titleSchema,
  type: z.enum(TICKET_TYPES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  labels: z.array(labelSchema).optional(),
  body: z.string().max(20_000).optional(),
  assignee: assigneeSchema.optional(),
};

const reviewShape = {
  mode: z.enum(REVIEW_MODES).default('human'),
  reviewer: agentNameSchema.nullable().default(null),
};

const conductorShape = {
  max_parallel: z.number().int().min(1).max(32).default(3),
  max_minutes: z.number().positive().max(1440).default(45),
  max_attempts: z.number().int().min(1).max(10).default(2),
  daily_budget_usd: z.number().min(0).default(20),
  base_branch: branchSchema.default('main'),
  setup: z.array(z.string().min(1).max(2000)).default([]),
  on_approve: z.enum(ON_APPROVE).default('pr'),
};

const automationsShape = {
  epic_auto_done: z.boolean().default(true),
  flag_stale: z.boolean().default(true),
  sprint_digest: z.boolean().default(true),
};

const configShape = {
  version: z.number().int().min(1),
  key: z
    .string()
    .regex(/^[A-Z][A-Z0-9]{1,7}$/, 'must be 2 to 8 capital letters or digits, such as GEN'),
  name: titleSchema,
  people: z.array(personNameSchema).default([]),
  // Sections are loose on purpose: a key added by a newer Clara survives a rewrite by an
  // older one instead of being dropped.
  review: z.looseObject(reviewShape).prefault({}),
  checks: z.array(z.looseObject(checkShape)).default([]),
  conductor: z.looseObject(conductorShape).prefault({}),
  routing: z.array(z.looseObject(routeShape)).default([]),
  wip_limits: z.partialRecord(z.enum(STATUSES), z.number().int().min(1)).default({}),
  stale_after_minutes: z.number().positive().max(525_600).default(120),
  git: z.looseObject({ auto_commit: z.boolean().default(false) }).prefault({}),
  notify: z.array(z.looseObject(notifyShape)).default([]),
  automations: z.looseObject(automationsShape).prefault({}),
  routines: z.array(z.looseObject(routineShape)).default([]),
};

/** `config.json` without the keys Clara does not know (those are kept separately). */
export const configSchema = z.object(configShape);
export type ConfigFront = Omit<Config, 'extra'>;

// ---------------------------------------------------------------------------------------
// Compile-time proof that the schemas and the hand-written interfaces agree
// ---------------------------------------------------------------------------------------

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
/** The schema yields at least the interface. Used where loose sections add an index signature. */
type Yields<A, B> = [A] extends [B] ? true : false;

/** If one of these lines stops compiling, a schema and its interface have drifted apart. */
export type SchemaProofs = [
  Assert<Same<z.output<typeof ticketFrontSchema>, TicketFront>>,
  Assert<Same<z.output<z.ZodObject<typeof linksShape>>, TicketLinks>>,
  Assert<Same<z.output<typeof sprintFrontSchema>, SprintFront>>,
  Assert<Same<z.output<typeof releaseFrontSchema>, ReleaseFront>>,
  Assert<Same<z.output<typeof agentFrontSchema>, AgentFront>>,
  Assert<Same<z.output<typeof viewSchema>, ViewFront>>,
  Assert<Same<z.output<typeof eventSchema>, Omit<Event, 'kind'> & { kind: string }>>,
  Assert<Yields<z.output<typeof configSchema>, ConfigFront>>,
];

/** The keys of each file kind in the order Clara writes them. */
export const TICKET_KEYS = Object.keys(ticketShape) as (keyof typeof ticketShape)[];
export const SPRINT_KEYS = Object.keys(sprintShape) as (keyof typeof sprintShape)[];
export const RELEASE_KEYS = Object.keys(releaseShape) as (keyof typeof releaseShape)[];
export const AGENT_KEYS = Object.keys(agentShape) as (keyof typeof agentShape)[];
export const VIEW_KEYS = Object.keys(viewShape) as (keyof typeof viewShape)[];
export const CONFIG_KEYS = Object.keys(configShape) as (keyof typeof configShape)[];

/** Key order inside the sections of `config.json`. */
export const CONFIG_SECTION_KEYS = {
  review: Object.keys(reviewShape),
  checks: Object.keys(checkShape),
  conductor: Object.keys(conductorShape),
  routing: Object.keys(routeShape),
  git: ['auto_commit'],
  notify: Object.keys(notifyShape),
  automations: Object.keys(automationsShape),
  routines: Object.keys(routineShape),
} as const;

// ---------------------------------------------------------------------------------------
// Reading a schema failure
// ---------------------------------------------------------------------------------------

export interface SchemaIssue {
  /** Where in the value, such as `conductor.max_parallel` or `labels.2`. Empty for the root. */
  path: string;
  message: string;
}

/** Turns a failed parse into plain sentences, one per problem, most specific first. */
export function schemaIssues(error: z.ZodError): SchemaIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

/** `status: must be one of ...; points: must not be negative` */
export function describeIssues(issues: readonly SchemaIssue[], limit = 3): string {
  const shown = issues
    .slice(0, limit)
    .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message));
  const more = issues.length > limit ? ` (and ${issues.length - limit} more)` : '';
  return shown.join('; ') + more;
}

/** What each published schema describes, by its file name in `clara/schemas`. */
const SCHEMA_TITLES = {
  config: [
    'Clara board config',
    '`.clara/config.json`: the project key, people, workflow and rules.',
  ],
  ticket: [
    'Clara ticket',
    'The front matter of `.clara/tickets/<ID>.md` and `.clara/archive/<ID>.md`.',
  ],
  sprint: ['Clara sprint', 'The front matter of `.clara/sprints/<ID>.md`.'],
  release: ['Clara release', 'The front matter of `.clara/releases/<ID>.md`.'],
  agent: ['Clara agent profile', 'The front matter of `.clara/agents/<name>.md`.'],
  view: ['Clara saved view', '`.clara/views/<name>.json`: a named query and how to show it.'],
  event: ['Clara activity event', 'One line of `.clara/activity/<YYYY-MM>.jsonl`.'],
} as const;

/**
 * JSON Schemas for the files in `.clara`, for editors and other tools. Every file Clara
 * writes passes. Clara reads a little more than they allow, to forgive hand edits: an empty
 * optional field, and a bare number where text belongs, such as a title of 404. The build
 * publishes them as `clara/schemas/<name>.schema.json`.
 */
export function jsonSchemas(): Record<keyof typeof SCHEMA_TITLES, Record<string, unknown>> {
  const options = { io: 'input', unrepresentable: 'any' } as const;
  const raw = {
    config: z.toJSONSchema(z.looseObject(configShape), options),
    ticket: z.toJSONSchema(z.looseObject(ticketShape), options),
    sprint: z.toJSONSchema(z.looseObject(sprintShape), options),
    release: z.toJSONSchema(z.looseObject(releaseShape), options),
    agent: z.toJSONSchema(z.looseObject(agentShape), options),
    view: z.toJSONSchema(z.looseObject(viewShape), options),
    event: z.toJSONSchema(eventSchema, options),
  };
  const titled = (name: keyof typeof SCHEMA_TITLES) => {
    const { $schema, ...rest } = raw[name] as Record<string, unknown>;
    const [title, description] = SCHEMA_TITLES[name];
    return { $schema, title, description, ...rest };
  };
  return {
    config: titled('config'),
    ticket: titled('ticket'),
    sprint: titled('sprint'),
    release: titled('release'),
    agent: titled('agent'),
    view: titled('view'),
    event: titled('event'),
  };
}
