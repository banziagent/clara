/**
 * A proposed plan (D10, D-120): what an agent suggests building from the idea, kept on this
 * machine in `.clara/.local/plans/<id>.json` until a person applies or discards it. Nothing in
 * a plan is on the board until it is applied, and applying creates everything in one commit.
 *
 * A plan names its own new epics and stories with short refs (`E1`, `S3`, `magic-links`), so
 * a story can sit under an epic, and wait for another story, before either exists. Anywhere a
 * ref goes, a ticket already on the board may go instead. A plan may also change tickets on
 * the board and name ones the idea no longer needs, which is what `clara plan --update` asks.
 * `clara split` proposes stories that are part of a ticket on the board (`parent`), and
 * `clara estimate` proposes only changes that size tickets, each with its reason.
 *
 * A person edits a plan before applying it: any item can be left out (`skip`), and each
 * field can be changed. `planProblems` says what stops a plan from being applied, so the same
 * words reach the agent that proposed it and the person reviewing it.
 */
import { z } from 'zod';
import { ULID } from '../env.js';
import { isTicketId } from './ids.js';
import {
  actorSchema,
  effortSchema,
  labelSchema,
  modelSchema,
  pointsSchema,
  ticketIdSchema,
  timestampSchema,
  titleSchema,
} from './schemas.js';
import { PRIORITIES, type TICKET_TYPES, type Ticket } from './types.js';

export const PLAN_STATUSES = ['review', 'applied', 'discarded'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

/** The kinds of work a story can be; epics are a list of their own. */
export const STORY_TYPES = [
  'story',
  'task',
  'bug',
  'chore',
  'spike',
] as const satisfies readonly Exclude<(typeof TICKET_TYPES)[number], 'epic'>[];

/** The most of each a plan holds: a plan is a few weeks of work, not a backlog's lifetime. */
export const PLAN_LIMITS = {
  epics: 20,
  stories: 150,
  sprints: 12,
  changes: 100,
  obsolete: 100,
  notes: 30,
} as const;

/** `E1`, `S3`, `magic-links`: a letter first, then letters, digits, `-` and `_`. */
const REF = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
/** What reads as a ticket id in any case, `gen-12`, so a ref can never be taken for one. */
const TICKET_SHAPED = /^[A-Za-z][A-Za-z0-9]*-[0-9]+$/;

export const planRefSchema = z
  .string()
  .regex(REF, 'must be a letter, then up to 39 letters, digits, - or _')
  .refine((ref) => !TICKET_SHAPED.test(ref), 'must not look like a ticket id');

/** A ref of this plan, or a ticket on the board: `S3` or `GEN-12`. */
const pointerSchema = z.string().trim().min(1).max(40);

const textSchema = (max: number) => z.string().trim().max(max, `must be at most ${max} characters`);
const criterionSchema = z
  .string()
  .trim()
  .min(1, 'must not be empty')
  .max(500, 'must be at most 500 characters');
const reasonSchema = z
  .string()
  .trim()
  .min(1, 'must not be empty')
  .max(1000, 'must be at most 1000 characters');
const lineSchema = z
  .string()
  .trim()
  .min(1, 'must not be empty')
  .max(1000, 'must be at most 1000 characters');
const labelsSchema = z.array(labelSchema).max(20).default([]);
/** True when a person left the item out. Left out of the file when false. */
const skipSchema = z.boolean().default(false);

export const planEpicSchema = z.strictObject({
  ref: planRefSchema,
  title: titleSchema,
  description: textSchema(20_000).default(''),
  labels: labelsSchema,
  skip: skipSchema,
});

export const planStorySchema = z.strictObject({
  ref: planRefSchema,
  title: titleSchema,
  type: z.enum(STORY_TYPES).default('story'),
  description: textSchema(20_000).default(''),
  criteria: z.array(criterionSchema).max(20).default([]),
  points: pointsSchema.optional(),
  priority: z.enum(PRIORITIES).default('p2'),
  labels: labelsSchema,
  /** The epic it belongs to: a ref of this plan, or an epic on the board. */
  epic: pointerSchema.optional(),
  /**
   * The ticket on the board it is part of, as `clara split` proposes: the story becomes a child
   * of that ticket. Only a ticket on the board, never a ref, since a story has no children.
   */
  parent: pointerSchema.optional(),
  /** What it waits for: refs of this plan's stories, or tickets on the board. */
  depends_on: z.array(pointerSchema).max(50).default([]),
  /** The suggested sprint it goes in, counting from 1. */
  sprint: z.number().int().min(1).max(PLAN_LIMITS.sprints).optional(),
  /** The Claude model and effort the planner suggests for the chat that does it (D-158). */
  model: modelSchema.optional(),
  effort: effortSchema.optional(),
  skip: skipSchema,
});

export const planSprintSchema = z.strictObject({
  name: titleSchema,
  goal: textSchema(500).optional(),
});

/** A change to a ticket on the board, from `clara plan --update`. */
export const planChangeSchema = z.strictObject({
  id: ticketIdSchema,
  title: titleSchema.optional(),
  /** Replaces the ticket's description, the text before its first section. */
  description: textSchema(20_000).optional(),
  /** Acceptance criteria to add. */
  criteria: z.array(criterionSchema).max(20).default([]),
  labels: z.array(labelSchema).max(20).default([]),
  points: pointsSchema.optional(),
  reason: reasonSchema,
  skip: skipSchema,
});

/** A ticket on the board the idea no longer needs; applying archives it. */
export const planObsoleteSchema = z.strictObject({
  id: ticketIdSchema,
  reason: reasonSchema,
  skip: skipSchema,
});

/** What an agent or person proposes: the plan without what Clara records about it. */
export const planContentShape = {
  /** A paragraph: what this plan builds and in what order. */
  summary: textSchema(2000).min(1, 'must not be empty'),
  epics: z.array(planEpicSchema).max(PLAN_LIMITS.epics).default([]),
  stories: z.array(planStorySchema).max(PLAN_LIMITS.stories).default([]),
  sprints: z.array(planSprintSchema).max(PLAN_LIMITS.sprints).default([]),
  changes: z.array(planChangeSchema).max(PLAN_LIMITS.changes).default([]),
  obsolete: z.array(planObsoleteSchema).max(PLAN_LIMITS.obsolete).default([]),
  risks: z.array(lineSchema).max(PLAN_LIMITS.notes).default([]),
  questions: z.array(lineSchema).max(PLAN_LIMITS.notes).default([]),
};

export const planSchema = z.strictObject({
  v: z.literal(1),
  id: z.string().regex(ULID, 'must be a ULID'),
  status: z.enum(PLAN_STATUSES),
  created: timestampSchema,
  /** Who proposed it. */
  by: actorSchema,
  /** The run that made it, when `clara plan` started an agent for it. */
  run: z.string().regex(ULID).optional(),
  ...planContentShape,
  applied: z
    .strictObject({
      ts: timestampSchema,
      by: actorSchema,
      /** Each new epic's and story's ref, and the ticket it became. */
      tickets: z.record(z.string(), ticketIdSchema),
      sprints: z.array(z.string()),
    })
    .optional(),
  discarded: z.strictObject({ ts: timestampSchema, by: actorSchema }).optional(),
});

export type Plan = z.output<typeof planSchema>;
export type PlanEpic = Plan['epics'][number];
export type PlanStory = Plan['stories'][number];
export type PlanChange = Plan['changes'][number];
export type PlanObsolete = Plan['obsolete'][number];
export type PlanContent = Pick<Plan, keyof typeof planContentShape>;

/** Where plans live in the local store. */
export const PLANS_PREFIX = 'plans';
export const planKey = (id: string) => `${PLANS_PREFIX}/${id}.json`;

/** The board as a plan is checked against: the tickets it may point at. */
export interface PlanBoard {
  /** A ticket by id, as written or as a number, live or archived; undefined when there is none. */
  find(pointer: string): { ticket: Ticket; archived: boolean } | undefined;
}

/** How a pointer in a plan resolves: to one of its own items, or to a ticket. */
export type Resolved =
  | { kind: 'epic'; item: PlanEpic }
  | { kind: 'story'; item: PlanStory }
  | { kind: 'ticket'; ticket: Ticket; archived: boolean }
  | undefined;

export function findItem(plan: PlanContent, ref: string): PlanEpic | PlanStory | undefined {
  const wanted = ref.toLowerCase();
  return (
    plan.epics.find((epic) => epic.ref.toLowerCase() === wanted) ??
    plan.stories.find((story) => story.ref.toLowerCase() === wanted)
  );
}

export function resolve(plan: PlanContent, board: PlanBoard, pointer: string): Resolved {
  const wanted = pointer.toLowerCase();
  const epic = plan.epics.find((each) => each.ref.toLowerCase() === wanted);
  if (epic !== undefined) return { kind: 'epic', item: epic };
  const story = plan.stories.find((each) => each.ref.toLowerCase() === wanted);
  if (story !== undefined) return { kind: 'story', item: story };
  if (!isTicketId(pointer.toUpperCase()) && !/^[0-9]+$/.test(pointer)) return undefined;
  const found = board.find(pointer);
  return found === undefined ? undefined : { kind: 'ticket', ...found };
}

/**
 * Everything that stops the plan from being applied as it stands, as sentences that say what
 * to change; empty when nothing does. Items left out are not checked, but an item kept that
 * needs one left out is.
 */
export function planProblems(plan: PlanContent, board: PlanBoard): string[] {
  const problems: string[] = [];
  const say = (text: string) => {
    if (!problems.includes(text)) problems.push(text);
  };

  const seen = new Map<string, string>();
  for (const item of [...plan.epics, ...plan.stories]) {
    const key = item.ref.toLowerCase();
    const other = seen.get(key);
    if (other !== undefined) say(`Two items are called ${item.ref}; give each its own ref.`);
    else seen.set(key, item.ref);
  }
  const kept = {
    epics: plan.epics.filter((epic) => !epic.skip),
    stories: plan.stories.filter((story) => !story.skip),
    changes: plan.changes.filter((change) => !change.skip),
    obsolete: plan.obsolete.filter((item) => !item.skip),
  };
  const all = plan.epics.length + plan.stories.length + plan.changes.length + plan.obsolete.length;
  if (all === 0) {
    say('The plan proposes no epics, stories, changes or obsolete tickets.');
  } else if (
    kept.epics.length + kept.stories.length + kept.changes.length + kept.obsolete.length ===
    0
  ) {
    say('Every item in the plan is left out, so applying it would change nothing.');
  }
  /** The tickets the plan archives, by id. */
  const archiving = new Set(
    kept.obsolete.flatMap((item) => {
      const found = board.find(item.id);
      return found === undefined ? [] : [found.ticket.id];
    }),
  );

  for (const story of kept.stories) {
    if (story.epic !== undefined) {
      const epic = resolve(plan, board, story.epic);
      if (epic === undefined) {
        say(`${story.ref} is under ${story.epic}, which is neither in the plan nor on the board.`);
      } else if (epic.kind === 'story') {
        say(`${story.ref} is under ${story.epic}, which is a story, not an epic.`);
      } else if (epic.kind === 'epic' && epic.item.skip) {
        say(
          `${story.ref} is under ${epic.item.ref}, which is left out. Keep ${epic.item.ref}, or move ${story.ref} out of it.`,
        );
      } else if (epic.kind === 'ticket') {
        if (epic.ticket.type !== 'epic') {
          say(
            `${story.ref} is under ${epic.ticket.id}, which is a ${epic.ticket.type}, not an epic.`,
          );
        } else if (epic.archived) {
          say(`${story.ref} is under ${epic.ticket.id}, which is archived.`);
        } else if (archiving.has(epic.ticket.id)) {
          say(`${story.ref} is under ${epic.ticket.id}, which the plan marks obsolete.`);
        }
      }
    }
    if (story.parent !== undefined) {
      const parent = resolve(plan, board, story.parent);
      if (parent === undefined) {
        say(`${story.ref} is part of ${story.parent}, which is not a ticket on the board.`);
      } else if (parent.kind !== 'ticket') {
        say(
          `${story.ref} is part of ${story.parent}, which is in the plan; a story can be part of a ticket on the board only.`,
        );
      } else if (parent.archived) {
        say(`${story.ref} is part of ${parent.ticket.id}, which is archived.`);
      } else if (archiving.has(parent.ticket.id)) {
        say(`${story.ref} is part of ${parent.ticket.id}, which the plan marks obsolete.`);
      }
    }
    if (story.sprint !== undefined && story.sprint > plan.sprints.length) {
      say(
        `${story.ref} is in sprint ${story.sprint}, but the plan suggests ${plan.sprints.length === 0 ? 'no sprints' : plan.sprints.length === 1 ? 'one sprint' : `${plan.sprints.length} sprints`}.`,
      );
    }
    for (const pointer of story.depends_on) {
      const target = resolve(plan, board, pointer);
      if (target === undefined) {
        say(`${story.ref} waits for ${pointer}, which is neither in the plan nor on the board.`);
      } else if (target.kind === 'epic') {
        say(`${story.ref} waits for ${target.item.ref}, an epic; a story waits for other stories.`);
      } else if (target.kind === 'story') {
        if (target.item === story) say(`${story.ref} waits for itself.`);
        else if (target.item.skip) {
          say(
            `${story.ref} waits for ${target.item.ref}, which is left out. Keep ${target.item.ref}, or take it out of what ${story.ref} waits for.`,
          );
        }
      } else if (archiving.has(target.ticket.id)) {
        say(`${story.ref} waits for ${target.ticket.id}, which the plan marks obsolete.`);
      }
    }
  }
  const cycle = findCycle(plan, board, kept.stories);
  if (cycle !== undefined)
    say(`The stories wait for each other in a circle: ${cycle.join(' → ')}.`);

  const named = new Set<string>();
  for (const item of [...kept.changes, ...kept.obsolete]) {
    const found = board.find(item.id);
    if (found === undefined) {
      say(`${item.id} is not on the board.`);
      continue;
    }
    if (found.archived) say(`${found.ticket.id} is archived already.`);
    if (named.has(found.ticket.id)) {
      say(`The plan names ${found.ticket.id} twice; change it once, or mark it obsolete.`);
    }
    named.add(found.ticket.id);
  }
  for (const change of kept.changes) {
    const changes =
      change.title !== undefined ||
      change.description !== undefined ||
      change.points !== undefined ||
      change.criteria.length > 0 ||
      change.labels.length > 0;
    if (!changes) say(`The change to ${change.id} changes nothing.`);
  }
  return problems;
}

/** The kept stories in an order where each comes after the plan stories it waits for. */
export function storyOrder(plan: PlanContent, board: PlanBoard): PlanStory[] {
  const kept = plan.stories.filter((story) => !story.skip);
  const placed = new Set<PlanStory>();
  const order: PlanStory[] = [];
  const visit = (story: PlanStory, path: Set<PlanStory>) => {
    if (placed.has(story) || path.has(story)) return;
    path.add(story);
    for (const pointer of story.depends_on) {
      const target = resolve(plan, board, pointer);
      if (target?.kind === 'story' && !target.item.skip) visit(target.item, path);
    }
    path.delete(story);
    placed.add(story);
    order.push(story);
  };
  for (const story of kept) visit(story, new Set());
  return order;
}

function findCycle(
  plan: PlanContent,
  board: PlanBoard,
  stories: readonly PlanStory[],
): string[] | undefined {
  const done = new Set<PlanStory>();
  const walk = (story: PlanStory, path: PlanStory[]): string[] | undefined => {
    const at = path.indexOf(story);
    if (at >= 0) return [...path.slice(at), story].map((each) => each.ref);
    if (done.has(story)) return undefined;
    for (const pointer of story.depends_on) {
      const target = resolve(plan, board, pointer);
      if (target?.kind !== 'story' || target.item.skip || target.item === story) continue;
      const cycle = walk(target.item, [...path, story]);
      if (cycle !== undefined) return cycle;
    }
    done.add(story);
    return undefined;
  };
  for (const story of stories) {
    const cycle = walk(story, []);
    if (cycle !== undefined) return cycle;
  }
  return undefined;
}

/** The plan as it is written to its file: defaults left out, keys in a fixed order. */
export function serializePlan(plan: Plan): string {
  const drop = <T extends Record<string, unknown>>(item: T): Partial<T> => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(item)) {
      if (value === undefined) continue;
      if (key === 'skip' && value === false) continue;
      if (Array.isArray(value) && value.length === 0 && key !== 'tickets') continue;
      if (key === 'description' && value === '') continue;
      out[key] = value;
    }
    return out as Partial<T>;
  };
  const record: Record<string, unknown> = {
    v: plan.v,
    id: plan.id,
    status: plan.status,
    created: plan.created,
    by: plan.by,
    ...(plan.run !== undefined && { run: plan.run }),
    summary: plan.summary,
    epics: plan.epics.map(drop),
    stories: plan.stories.map(drop),
    sprints: plan.sprints.map(drop),
    changes: plan.changes.map(drop),
    obsolete: plan.obsolete.map(drop),
    risks: plan.risks,
    questions: plan.questions,
    ...(plan.applied !== undefined && { applied: plan.applied }),
    ...(plan.discarded !== undefined && { discarded: plan.discarded }),
  };
  return `${JSON.stringify(record, null, 2)}\n`;
}
