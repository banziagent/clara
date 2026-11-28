/**
 * Plans (D10, D-120). An agent, or a person, proposes a plan: epics, stories with acceptance
 * criteria, sizes and dependencies, a suggested sprint split, changes to tickets already on
 * the board, tickets the idea no longer needs, risks and open questions. The plan is kept on
 * this machine, in `.clara/.local/plans/`, while a person reviews and edits it; nothing in it
 * is on the board until they apply it, and applying it creates everything in one commit.
 */
import { z } from 'zod';
import { LOG_PATH, withLogEntry } from '../brain/wiki.js';
import { fail } from '../errors.js';
import { addCriteria, isRaw, setPreamble } from '../format/body.js';
import { slugify } from '../model/ids.js';
import {
  PLAN_STATUSES,
  PLANS_PREFIX,
  type Plan,
  type PlanBoard,
  planContentShape,
  planKey,
  planProblems,
  planSchema,
  resolve,
  STORY_TYPES,
  serializePlan,
  storyOrder,
} from '../model/plan.js';
import {
  effortSchema,
  labelSchema,
  modelSchema,
  pointsSchema,
  titleSchema,
} from '../model/schemas.js';
import { type Event, PRIORITIES } from '../model/types.js';
import type { LocalStore } from '../storage/types.js';
import { defineOperation } from './define.js';
import { sprintCreate } from './sprints.js';
import { ticketArchive, ticketCreate, ticketUpdate } from './tickets.js';
import type { Transaction } from './tx.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
const NO_MCP = ['cli', 'rest', 'sdk'] as const;
const EVERY_DOOR = ['cli', 'mcp', 'rest', 'sdk'] as const;

// -----------------------------------------------------------------------------------------
// Where plans are kept
// -----------------------------------------------------------------------------------------

export interface PlanStore {
  /** Every plan that can be read, newest first, and the keys of the ones that cannot. */
  list(): Promise<{ plans: Plan[]; unreadable: string[] }>;
  /** A plan and the text it was read from, or undefined when there is none. */
  read(id: string): Promise<{ plan: Plan; text: string } | undefined>;
  /** Saves a new plan; false when one with its id exists already. */
  add(plan: Plan): Promise<boolean>;
  /** Saves a plan over the text it was read from; false when the file changed since. */
  replace(plan: Plan, text: string): Promise<boolean>;
}

export function planStore(local: LocalStore): PlanStore {
  const parse = (text: string): Plan | undefined => {
    try {
      const parsed = planSchema.safeParse(JSON.parse(text));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    async list() {
      const plans: Plan[] = [];
      const unreadable: string[] = [];
      for (const key of await local.keys(PLANS_PREFIX)) {
        if (!key.endsWith('.json')) continue;
        const text = await local.get(key);
        if (text === null) continue;
        const plan = parse(text);
        if (plan === undefined || key !== planKey(plan.id)) unreadable.push(key);
        else plans.push(plan);
      }
      return { plans: plans.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)), unreadable };
    },
    async read(id) {
      const text = await local.get(planKey(id));
      if (text === null) return undefined;
      const plan = parse(text);
      if (plan === undefined) {
        throw fail(
          'PARSE_ERROR',
          `The plan ${id} cannot be read.`,
          `Fix or delete .clara/.local/${planKey(id)}; \`clara plan\` makes a new one.`,
          { plan: id },
        );
      }
      return { plan, text };
    },
    add: (plan) => local.swap(planKey(plan.id), null, serializePlan(planSchema.parse(plan))),
    replace: (plan, text) =>
      local.swap(planKey(plan.id), text, serializePlan(planSchema.parse(plan))),
  };
}

function storeOf(tx: Transaction): PlanStore {
  if (tx.local === undefined) {
    throw fail(
      'NO_PLAN',
      'Plans are kept on the machine that made them, and there is none here.',
      'Review and apply a plan on the machine where `clara plan` ran.',
    );
  }
  return planStore(tx.local);
}

/** The board as a plan sees it: any ticket by any accepted form of its id. */
export function planBoard(tx: Transaction): PlanBoard {
  return {
    find(pointer) {
      let id: string;
      try {
        id = tx.ticketId(pointer);
      } catch {
        return undefined;
      }
      const ticket = tx.findTicket(id);
      return ticket === undefined ? undefined : { ticket, archived: tx.isArchived(id) };
    },
  };
}

const planIdIn = z
  .string()
  .trim()
  .regex(
    /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{6,26}$/,
    'must be a plan id, or its first 6 or more characters',
  )
  .describe(
    'The plan: its id, or the first characters of it. Left out, the newest plan in review.',
  );

/** The events that `clara undo` took back. */
async function undoneEvents(tx: Transaction): Promise<{ events: Event[]; undone: Set<string> }> {
  const events = await tx.allEvents();
  const undone = new Set<string>();
  for (const event of events) {
    if (event.kind !== 'undone') continue;
    const ids = event.data?.events;
    if (Array.isArray(ids)) for (const each of ids) undone.add(String(each));
  }
  return { events, undone };
}

/**
 * What the log says of each plan it applied: the application that stands, or undefined when
 * `clara undo` took back every one. The log says whether a plan is on the board, not the plan's
 * file, which is written after the commit and can miss it.
 */
type Applications = ReadonlyMap<string, Event | undefined>;

async function applications(tx: Transaction): Promise<Applications> {
  const { events, undone } = await undoneEvents(tx);
  const standing = new Map<string, Event | undefined>();
  for (const event of events) {
    if (event.kind !== 'plan_applied') continue;
    const plan = String(event.data?.plan);
    if (!undone.has(event.id)) standing.set(plan, event);
    else if (!standing.has(plan)) standing.set(plan, undefined);
  }
  return standing;
}

const appliedRecord = planSchema.shape.applied.unwrap();

/**
 * The plan as the log has it: on the board while an application stands, whatever its file says,
 * and back in review once every application was undone.
 */
function asLogged(plan: Plan, logged: Applications): Plan {
  if (!logged.has(plan.id)) return plan;
  const standing = logged.get(plan.id);
  if (standing === undefined) {
    if (plan.status !== 'applied') return plan;
    const { applied: _undone, ...rest } = plan;
    return { ...rest, status: 'review' };
  }
  if (plan.status === 'applied') return plan;
  // The commit stood and the file was not written after it: the event says what was made.
  const { discarded: _never, ...rest } = plan;
  const record = appliedRecord.safeParse({
    ts: standing.ts,
    by: standing.actor,
    tickets: standing.data?.tickets ?? {},
    sprints: standing.data?.sprints ?? [],
  });
  return {
    ...rest,
    status: 'applied',
    applied: record.success
      ? record.data
      : { ts: standing.ts, by: standing.actor, tickets: {}, sprints: [] },
  };
}

/** The plans on this machine, each as the log has it. */
async function loggedPlans(tx: Transaction, store: PlanStore) {
  const { plans, unreadable } = await store.list();
  const logged = await applications(tx);
  return { plans: plans.map((plan) => asLogged(plan, logged)), unreadable, logged };
}

/** The plan asked for, or the newest one in review. */
async function pick(
  tx: Transaction,
  id: string | undefined,
): Promise<{ plan: Plan; text: string; store: PlanStore }> {
  const store = storeOf(tx);
  const { plans, logged } = await loggedPlans(tx, store);
  let chosen: Plan | undefined;
  if (id === undefined) {
    chosen = plans.find((plan) => plan.status === 'review');
    if (chosen === undefined) {
      throw fail(
        'NO_PLAN',
        'No plan is waiting for review on this machine.',
        'Write the idea in .clara/idea.md and run `clara plan`, or list every plan with `clara plan list`.',
      );
    }
  } else {
    const wanted = id.toUpperCase();
    const matches = plans.filter((plan) => plan.id.startsWith(wanted));
    if (matches.length > 1) {
      throw fail(
        'INVALID_INPUT',
        `${id} is the start of ${matches.length} plans' ids.`,
        'Give more of the id. `clara plan list` shows them.',
        { plan: id },
      );
    }
    chosen = matches[0];
    if (chosen === undefined) {
      throw fail(
        'NO_PLAN',
        `There is no plan ${id} on this machine.`,
        '`clara plan list` shows every plan.',
        {
          plan: id,
        },
      );
    }
  }
  const read = await store.read(chosen.id);
  if (read === undefined) {
    throw fail('NO_PLAN', `The plan ${chosen.id} is gone.`, '`clara plan list` shows every plan.');
  }
  return { plan: asLogged(read.plan, logged), text: read.text, store };
}

function mustBeInReview(plan: Plan, doing: string): void {
  if (plan.status === 'review') return;
  throw fail(
    'PLAN_STATUS',
    `The plan ${plan.id} is ${plan.status}, so it cannot be ${doing}.`,
    plan.status === 'applied'
      ? 'Its tickets are on the board: change them there. `clara plan --update` proposes what to change next.'
      : 'Run `clara plan` for a new one.',
    { plan: plan.id, status: plan.status },
  );
}

/** The problems as one refusal, so the agent or person who has to fix them sees them all. */
function refuseProblems(problems: readonly string[], fix: string): never {
  const listed =
    problems.length === 1
      ? (problems[0] as string)
      : problems.map((problem, index) => `(${index + 1}) ${problem}`).join(' ');
  throw fail(
    'PLAN_PROBLEMS',
    `${problems.length === 1 ? 'The plan has a problem' : `The plan has ${problems.length} problems`}: ${listed}`,
    fix,
    { problems: [...problems] },
  );
}

// -----------------------------------------------------------------------------------------
// What the operations give back
// -----------------------------------------------------------------------------------------

/** A ticket on the board a plan names, so a plan can be shown without looking each one up. */
const namedTicketOut = z.object({ title: z.string(), status: z.string(), type: z.string() });

const planShownOut = z.object({
  plan: planSchema,
  /** What stops it from being applied as it stands; empty when nothing does. */
  problems: z.array(z.string()),
  /** The tickets on the board it names, by id. */
  tickets: z.record(z.string(), namedTicketOut),
});

export type PlanShown = z.output<typeof planShownOut>;

function shown(tx: Transaction, plan: Plan) {
  const board = planBoard(tx);
  const tickets: Record<string, z.output<typeof namedTicketOut>> = {};
  const pointers = [
    ...plan.stories.flatMap((story) => [
      ...(story.epic === undefined ? [] : [story.epic]),
      ...(story.parent === undefined ? [] : [story.parent]),
      ...story.depends_on,
    ]),
    ...plan.changes.map((change) => change.id),
    ...plan.obsolete.map((item) => item.id),
  ];
  for (const pointer of pointers) {
    const found = resolve(plan, board, pointer);
    if (found?.kind !== 'ticket') continue;
    tickets[found.ticket.id] = {
      title: found.ticket.title,
      status: found.archived ? 'archived' : found.ticket.status,
      type: found.ticket.type,
    };
  }
  return {
    plan,
    problems: plan.status === 'review' ? planProblems(plan, board) : [],
    tickets,
  };
}

export const planSummaryOut = z.object({
  id: z.string(),
  status: z.enum(PLAN_STATUSES),
  created: z.string(),
  by: z.string(),
  summary: z.string(),
  run: z.string().optional(),
  epics: z.number().int(),
  stories: z.number().int(),
  changes: z.number().int(),
  obsolete: z.number().int(),
});
export type PlanSummary = z.output<typeof planSummaryOut>;

function summaryOf(plan: Plan): PlanSummary {
  const kept = <T extends { skip: boolean }>(items: readonly T[]) =>
    items.filter((item) => !item.skip).length;
  return {
    id: plan.id,
    status: plan.status,
    created: plan.created,
    by: plan.by,
    summary: plan.summary,
    ...(plan.run !== undefined && { run: plan.run }),
    epics: kept(plan.epics),
    stories: kept(plan.stories),
    changes: kept(plan.changes),
    obsolete: kept(plan.obsolete),
  };
}

// -----------------------------------------------------------------------------------------
// Propose, read and list
// -----------------------------------------------------------------------------------------

export const planPropose = defineOperation({
  name: 'plan.propose',
  title: 'Propose a plan',
  description:
    'Saves a plan for a person to review, edit and apply; nothing reaches the board until they do. Give epics and stories short refs of your own (E1, S1), so a story can name its epic and the stories it waits for before any of them exists; a ticket already on the board can be named by its id instead. Stories are small enough for one working session, 1 to 5 points, each with a title that starts with a verb and acceptance criteria a reviewer can check. With an idea already partly on the board, also give `changes` to tickets there and the `obsolete` ones the idea no longer needs. A plan that names a ticket that is not there, or whose stories wait for each other in a circle, is refused with every problem listed.',
  input: z.strictObject(planContentShape),
  output: z.object({ plan: planSchema }),
  callers: PEOPLE_AND_AGENTS,
  // At the terminal a person plans with `clara plan`, which asks an agent for the plan;
  // scripts propose one through REST and the SDK.
  doors: ['mcp', 'rest', 'sdk'],
  readOnly: false,
  async run(tx, input) {
    const store = storeOf(tx);
    const plan: Plan = planSchema.parse({
      v: 1,
      id: tx.env.ids.event(),
      status: 'review',
      created: tx.ts,
      by: tx.actor,
      ...input,
    });
    const problems = planProblems(plan, planBoard(tx));
    if (problems.length > 0) {
      refuseProblems(problems, 'Fix each one and propose the plan again; nothing was saved.');
    }
    if (!(await store.add(plan))) {
      throw fail('CONFLICT', `A plan ${plan.id} exists already.`, 'Propose it again.');
    }
    return { plan };
  },
});

export const planShow = defineOperation({
  name: 'plan.show',
  title: 'Show a plan',
  description:
    'One plan as proposed and edited, what stops it from being applied, and the tickets on the board it names. Left out, the newest plan waiting for review.',
  input: z.strictObject({ id: planIdIn.optional() }),
  output: planShownOut,
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx, input) {
    const { plan } = await pick(tx, input.id);
    return shown(tx, plan);
  },
});

export const planList = defineOperation({
  name: 'plan.list',
  title: 'List plans',
  description:
    'The plans on this machine, newest first: those waiting for review, applied and discarded, with how much each holds.',
  input: z.strictObject({ status: z.enum(PLAN_STATUSES).optional() }),
  output: z.object({ plans: z.array(planSummaryOut) }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx, input) {
    if (tx.local === undefined) return { plans: [] };
    const { plans, unreadable } = await loggedPlans(tx, planStore(tx.local));
    for (const key of unreadable) {
      tx.warn(`.clara/.local/${key} cannot be read as a plan, so it is left out.`);
    }
    return {
      plans: plans
        .filter((plan) => input.status === undefined || plan.status === input.status)
        .map(summaryOf),
    };
  },
});

// -----------------------------------------------------------------------------------------
// Edit and discard
// -----------------------------------------------------------------------------------------

const EDIT_FIELDS = {
  epic: ['skip', 'title', 'description', 'labels'],
  story: [
    'skip',
    'title',
    'type',
    'description',
    'criteria',
    'points',
    'priority',
    'labels',
    'epic',
    'parent',
    'depends_on',
    'sprint',
    'model',
    'effort',
  ],
  change: ['skip', 'title', 'description', 'criteria', 'labels', 'points', 'reason'],
  obsolete: ['skip', 'reason'],
} as const;

const editIn = z.strictObject({
  id: planIdIn.optional(),
  item: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .describe(
      'What to change: the ref of an epic or story in the plan, or the id of a ticket the plan changes or marks obsolete.',
    ),
  skip: z
    .boolean()
    .optional()
    .describe('True leaves the item out when the plan is applied; false keeps it.'),
  title: titleSchema.optional(),
  type: z.enum(STORY_TYPES).optional(),
  description: z.string().trim().max(20_000).optional(),
  criteria: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  points: pointsSchema.nullable().optional(),
  priority: z.enum(PRIORITIES).optional(),
  labels: z.array(labelSchema).max(20).optional(),
  epic: z.string().trim().min(1).max(40).nullable().optional(),
  parent: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .nullable()
    .optional()
    .describe('The ticket on the board the story is part of; null makes it stand alone.'),
  depends_on: z.array(z.string().trim().min(1).max(40)).max(50).optional(),
  sprint: z.number().int().min(1).nullable().optional(),
  model: modelSchema.nullable().optional(),
  effort: effortSchema.nullable().optional(),
  reason: z.string().trim().min(1).max(1000).optional(),
});
type EditIn = z.output<typeof editIn>;

/** The plan with one item changed as asked. Refuses a field the item does not have. */
function edited(plan: Plan, input: EditIn): Plan {
  const wanted = input.item.toLowerCase();
  const given = (Object.keys(input) as (keyof EditIn)[]).filter(
    (key) => key !== 'id' && key !== 'item' && input[key] !== undefined,
  );
  const check = (kind: keyof typeof EDIT_FIELDS, name: string) => {
    const allowed: readonly string[] = EDIT_FIELDS[kind];
    const wrong = given.filter((key) => !allowed.includes(key));
    if (wrong.length > 0) {
      throw fail(
        'INVALID_INPUT',
        `${name} has no ${wrong.join(' or ')} to change.`,
        `For ${kind === 'obsolete' ? 'a ticket marked obsolete' : `a${kind === 'epic' ? 'n' : ''} ${kind}`}, change ${allowed.join(', ')}.`,
        { item: input.item, fields: wrong },
      );
    }
    if (given.length === 0) {
      throw fail(
        'INVALID_INPUT',
        `Nothing to change on ${name}.`,
        `Give one of ${allowed.join(', ')}.`,
      );
    }
  };
  /** Sets each field given; `null` clears an optional one. */
  const apply = <T extends Record<string, unknown>>(item: T): T => {
    const next: Record<string, unknown> = { ...item };
    for (const key of given) {
      const value = input[key];
      if (value === null) delete next[key];
      else next[key] = value;
    }
    return next as T;
  };

  const epic = plan.epics.findIndex((each) => each.ref.toLowerCase() === wanted);
  if (epic >= 0) {
    const item = plan.epics[epic] as Plan['epics'][number];
    check('epic', item.ref);
    return { ...plan, epics: plan.epics.map((each, i) => (i === epic ? apply(each) : each)) };
  }
  const story = plan.stories.findIndex((each) => each.ref.toLowerCase() === wanted);
  if (story >= 0) {
    const item = plan.stories[story] as Plan['stories'][number];
    check('story', item.ref);
    return { ...plan, stories: plan.stories.map((each, i) => (i === story ? apply(each) : each)) };
  }
  const id = wanted.toUpperCase();
  const change = plan.changes.findIndex((each) => each.id === id);
  if (change >= 0) {
    check('change', `The change to ${id}`);
    return { ...plan, changes: plan.changes.map((each, i) => (i === change ? apply(each) : each)) };
  }
  const obsolete = plan.obsolete.findIndex((each) => each.id === id);
  if (obsolete >= 0) {
    check('obsolete', `${id}, marked obsolete,`);
    return {
      ...plan,
      obsolete: plan.obsolete.map((each, i) => (i === obsolete ? apply(each) : each)),
    };
  }
  const refs = [...plan.epics, ...plan.stories].map((each) => each.ref);
  throw fail(
    'NOT_FOUND',
    `The plan has no item ${input.item}.`,
    refs.length > 0
      ? `Its epics and stories are ${refs.slice(0, 12).join(', ')}${refs.length > 12 ? ' and more' : ''}; \`clara plan show\` lists everything.`
      : '`clara plan show` lists everything in it.',
    { item: input.item },
  );
}

export const planEdit = defineOperation({
  name: 'plan.edit',
  title: 'Edit a plan',
  description:
    'Changes one item of a plan in review, or leaves it out with `skip`. `null` clears points, the epic, the parent or the sprint. Gives back the plan and what still stops it from being applied, which may be nothing.',
  input: editIn,
  output: planShownOut,
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  async run(tx, input) {
    // Another window may save the plan in between: read and write again until one wins.
    for (let attempt = 1; ; attempt++) {
      const { plan, text, store } = await pick(tx, input.id);
      mustBeInReview(plan, 'edited');
      const next = planSchema.safeParse(edited(plan, input));
      if (!next.success) {
        const issue = next.error.issues[0];
        throw fail(
          'INVALID_INPUT',
          `That would leave ${input.item} with ${String(issue?.path.at(-1) ?? 'a field')} that ${issue?.message ?? 'is not valid'}.`,
          'Change the value and try again.',
        );
      }
      if (await store.replace(next.data, text)) return shown(tx, next.data);
      if (attempt >= 3) {
        throw fail('CONFLICT', 'The plan keeps changing while this edit is saved.', 'Try again.');
      }
    }
  },
});

export const planDiscard = defineOperation({
  name: 'plan.discard',
  title: 'Discard a plan',
  description:
    'Sets a plan in review aside without applying it. It stays on this machine, so `clara plan list` still shows it. Discarding one already discarded changes nothing.',
  input: z.strictObject({ id: planIdIn.optional() }),
  output: z.object({ plan: planSchema, changed: z.boolean() }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  async run(tx, input) {
    const { plan, text, store } = await pick(tx, input.id);
    if (plan.status === 'discarded') return { plan, changed: false };
    mustBeInReview(plan, 'discarded');
    const discarded: Plan = {
      ...plan,
      status: 'discarded',
      discarded: { ts: tx.ts, by: tx.actor },
    };
    if (!(await store.replace(discarded, text))) {
      throw fail('CONFLICT', 'The plan changed while it was being discarded.', 'Try again.');
    }
    return { plan: discarded, changed: true };
  },
});

// -----------------------------------------------------------------------------------------
// Apply
// -----------------------------------------------------------------------------------------

const appliedOut = z.object({
  plan: planSchema,
  /** The epics, then the stories, it created, in the order they were made. */
  created: z.array(z.string()),
  changed: z.array(z.string()),
  archived: z.array(z.string()),
  sprints: z.array(z.string()),
});
export type PlanApplied = z.output<typeof appliedOut>;

/**
 * A note in `phases/` for each sprint the plan made (D-171): its goal and its stories, linked,
 * so the graph shows the plan's stages and a chat on one ticket finds the rest of its phase.
 */
async function phaseNotes(
  tx: Transaction,
  plan: Plan,
  sprintIds: ReadonlyMap<number, string>,
  order: readonly { ref: string; title: string; sprint?: number | undefined }[],
  tickets: Readonly<Record<string, string>>,
): Promise<void> {
  if (tx.config.brain?.remember === false || sprintIds.size === 0) return;
  const log = await tx.storage.read(LOG_PATH);
  let text = log?.content;
  for (const [number, id] of sprintIds) {
    const sprint = plan.sprints[number - 1];
    if (sprint === undefined) continue;
    const path = `phases/${id}-${slugify(sprint.name, 60) || 'phase'}.md`;
    if ((await tx.storage.read(path)) !== null) continue;
    const stories = order.filter((story) => story.sprint === number);
    const lines = [
      '---',
      `title: ${JSON.stringify(sprint.name)}`,
      'type: phase',
      `sprint: ${id}`,
      `plan: ${plan.id}`,
      'tags: [phase]',
      '---',
      `# ${sprint.name}`,
      '',
      `Phase ${number} of the plan applied on ${tx.today}, worked as sprint [[${id}]].`,
      ...(sprint.goal === undefined || sprint.goal === '' ? [] : ['', `**Goal:** ${sprint.goal}`]),
      '',
      '## Tickets',
      '',
      ...stories.map((story) => `- [[${tickets[story.ref]}]] ${story.title}`),
      '',
    ];
    tx.writeFile(path, lines.join('\n'), null);
    text = withLogEntry(text, tx.today, 'phase', sprint.name, tx.config.name);
  }
  if (text !== undefined && text !== log?.content) tx.writeFile(LOG_PATH, text, log?.tag ?? null);
}

export const planApply = defineOperation({
  name: 'plan.apply',
  title: 'Apply a plan',
  description:
    'Puts a plan on the board in one commit: the suggested sprints that hold kept stories, then the epics, then the stories in the order of what they wait for, then the changes, then the obsolete tickets archived. Items left out are not applied. New tickets are ready, in todo, unless `status` says backlog. A plan is applied once. An agent applies one only when a person said to, and passes their words in `said`, which the log keeps.',
  input: z.strictObject({
    id: planIdIn.optional(),
    status: z
      .enum(['todo', 'backlog'])
      .default('todo')
      .describe('Where the new tickets go: todo, ready for work, or the backlog.'),
    sprints: z
      .boolean()
      .default(true)
      .describe('False leaves the suggested sprints out, and the stories in no sprint.'),
    said: z
      .string()
      .trim()
      .min(1, 'must not be empty')
      .max(1000, 'must be at most 1000 characters')
      .optional()
      .describe(
        'The words in which the person said to apply it, as they wrote them. An agent must pass them.',
      ),
  }),
  output: appliedOut,
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx, input) {
    // `pick` asks the log: a plan whose application stands is applied whatever its file says,
    // and one whose application was undone is in review again, so it can be applied again.
    if (tx.isAgent && input.said === undefined) {
      throw fail(
        'INVALID_INPUT',
        'An agent applies a plan only when a person said to.',
        'Show the person the plan and ask. When they agree, apply it again with `said`, their words; or leave it for them to apply beside the idea in the web app.',
      );
    }
    const { plan, text, store } = await pick(tx, input.id);
    mustBeInReview(plan, 'applied');

    const board = planBoard(tx);
    const problems = planProblems(plan, board);
    if (problems.length > 0) {
      refuseProblems(problems, 'Fix each one with `clara plan edit`, then apply it again.');
    }

    const status = input.status;
    const order = storyOrder(plan, board);
    const sprintIds = new Map<number, string>();
    if (input.sprints) {
      const used = new Set(
        order.flatMap((story) => (story.sprint === undefined ? [] : [story.sprint])),
      );
      for (const [index, sprint] of plan.sprints.entries()) {
        if (!used.has(index + 1)) continue;
        const made = await sprintCreate.run(
          tx,
          sprintCreate.input.parse({
            name: sprint.name,
            ...(sprint.goal !== undefined && sprint.goal !== '' && { goal: sprint.goal }),
          }),
        );
        sprintIds.set(index + 1, made.sprint.id);
      }
    }

    const tickets: Record<string, string> = {};
    const created: string[] = [];
    const idOf = (pointer: string): string => {
      const found = resolve(plan, board, pointer);
      if (found === undefined) throw new Error(`${pointer} was checked but does not resolve.`);
      return found.kind === 'ticket' ? found.ticket.id : (tickets[found.item.ref] as string);
    };
    for (const epic of plan.epics) {
      if (epic.skip) continue;
      const { ticket } = await ticketCreate.run(
        tx,
        ticketCreate.input.parse({
          title: epic.title,
          type: 'epic',
          status,
          labels: epic.labels,
          description: epic.description,
        }),
      );
      tickets[epic.ref] = ticket.id;
      created.push(ticket.id);
    }
    for (const story of order) {
      const sprint = story.sprint === undefined ? undefined : sprintIds.get(story.sprint);
      const { ticket } = await ticketCreate.run(
        tx,
        ticketCreate.input.parse({
          title: story.title,
          type: story.type,
          status,
          priority: story.priority,
          labels: story.labels,
          description: story.description,
          criteria: story.criteria,
          depends_on: story.depends_on.map(idOf),
          ...(story.points !== undefined && { points: story.points }),
          ...(story.model !== undefined && { model: story.model }),
          ...(story.effort !== undefined && { effort: story.effort }),
          ...(story.epic !== undefined && { epic: idOf(story.epic) }),
          ...(story.parent !== undefined && { parent: idOf(story.parent) }),
          ...(sprint !== undefined && { sprint }),
        }),
      );
      tickets[story.ref] = ticket.id;
      created.push(ticket.id);
    }

    const changed: string[] = [];
    for (const change of plan.changes) {
      if (change.skip) continue;
      const ticket = tx.ticket(change.id);
      let body = ticket.body;
      if (change.description !== undefined) body = setPreamble(body, change.description);
      body = addCriteria(body, change.criteria);
      await ticketUpdate.run(
        tx,
        ticketUpdate.input.parse({
          id: ticket.id,
          add_labels: change.labels,
          ...(change.title !== undefined && { title: change.title }),
          ...(change.points !== undefined && { points: change.points }),
          ...(body !== ticket.body && { body }),
          // Rewording a ticket a person wrote refines it, so what they first wrote is kept in
          // its "Original" section (D-160), as `clara refine` promises.
          ...(isRaw(ticket) &&
            (change.title !== undefined || change.description !== undefined) && { refine: true }),
        }),
      );
      changed.push(ticket.id);
    }
    const archived: string[] = [];
    for (const item of plan.obsolete) {
      if (item.skip) continue;
      const { ticket } = await ticketArchive.run(tx, ticketArchive.input.parse({ id: item.id }));
      archived.push(ticket.id);
    }

    const sprints = [...sprintIds.values()];
    await phaseNotes(tx, plan, sprintIds, order, tickets);
    tx.emit('plan_applied', {
      data: {
        plan: plan.id,
        created,
        changed,
        archived,
        sprints,
        tickets,
        ...(input.said !== undefined && { said: input.said }),
      },
    });
    const applied: Plan = {
      ...plan,
      status: 'applied',
      applied: { ts: tx.ts, by: tx.actor, tickets, sprints },
    };
    tx.afterCommit(async () => {
      // When the file changed meanwhile, the log still has the plan on the board (`asLogged`).
      await store.replace(applied, text);
    });
    return { plan: applied, created, changed, archived, sprints };
  },
});
