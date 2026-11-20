/**
 * The plan beside the idea (SPEC D7, D10): a plan's stories under their epics, the words that
 * describe each item, and what an edit sends to `plan.edit`. Apart from the page, so the tree's
 * shape and every edit are tested without a browser.
 */
import { TICKET_TYPES } from '../../../library/model/types.js';
import type {
  Plan,
  PlanApplied,
  PlanChange,
  PlanEpic,
  PlanStory,
  PlanSummary,
} from '../../client/types.js';
import { plural } from '../../lib/format.js';
import { typedCriteria } from '../../lib/ticket-text.js';

/** What a story can be: any ticket type but an epic (`STORY_TYPES` in library/model/plan.ts). */
export const STORY_TYPES = TICKET_TYPES.filter((type) => type !== 'epic');

/** A ticket on the board a plan names, as `plan.show` gives it. */
export interface NamedTicket {
  title: string;
  status: string;
  type: string;
}

/** The id a pointer names on this board: `gen-12` and `12` are both `GEN-12`. */
export function ticketKey(pointer: string, key: string): string {
  const trimmed = pointer.trim();
  return /^[0-9]+$/.test(trimmed) ? `${key}-${trimmed}` : trimmed.toUpperCase();
}

/** The epic a branch of the tree hangs from. */
export type BranchEpic =
  | { kind: 'plan'; epic: PlanEpic }
  | { kind: 'board'; id: string; ticket: NamedTicket | undefined }
  | { kind: 'none' };

export interface Branch {
  epic: BranchEpic;
  stories: PlanStory[];
}

/**
 * The plan's stories under their epics: the plan's own epics first, in its order and each
 * shown even with no story yet; then epics on the board, in the order the stories name them;
 * then the stories in no epic. A story under an epic that is nowhere hangs from what it names,
 * so the problem the plan reports about it has a place on the page.
 */
export function branches(
  plan: Plan,
  tickets: Readonly<Record<string, NamedTicket>>,
  key: string,
): Branch[] {
  const own = plan.epics.map((epic) => ({
    epic: { kind: 'plan', epic } as BranchEpic,
    stories: [] as PlanStory[],
  }));
  const byRef = new Map(plan.epics.map((epic, index) => [epic.ref.toLowerCase(), own[index]]));
  const board = new Map<string, Branch>();
  const loose: PlanStory[] = [];
  for (const story of plan.stories) {
    if (story.epic === undefined) {
      loose.push(story);
      continue;
    }
    const mine = byRef.get(story.epic.toLowerCase());
    if (mine !== undefined) {
      mine.stories.push(story);
      continue;
    }
    const id = ticketKey(story.epic, key);
    let branch = board.get(id);
    if (branch === undefined) {
      branch = { epic: { kind: 'board', id, ticket: tickets[id] }, stories: [] };
      board.set(id, branch);
    }
    branch.stories.push(story);
  }
  return [
    ...(own as Branch[]),
    ...board.values(),
    ...(loose.length > 0 ? [{ epic: { kind: 'none' } as BranchEpic, stories: loose }] : []),
  ];
}

/** The suggested sprint a story goes in, by its number, as the plan names it. */
export function sprintName(plan: Plan, sprint: number | undefined): string | undefined {
  if (sprint === undefined) return undefined;
  return plan.sprints[sprint - 1]?.name ?? `Sprint ${sprint}`;
}

/**
 * The facts of a story beside its title: what it is, its size, its sprint, the ticket it is
 * part of (from `clara split`), what it waits for.
 */
export function storyFacts(plan: Plan, story: PlanStory): string[] {
  const facts: string[] = [];
  if (story.type !== 'story') facts.push(story.type);
  if (story.points !== undefined) facts.push(plural(story.points, 'point'));
  if (story.priority !== 'p2') facts.push(story.priority.toUpperCase());
  const sprint = sprintName(plan, story.sprint);
  if (sprint !== undefined) facts.push(sprint);
  if (story.parent !== undefined) facts.push(`part of ${story.parent.toUpperCase()}`);
  if (story.depends_on.length > 0) facts.push(`waits for ${story.depends_on.join(', ')}`);
  if (story.criteria.length > 0) facts.push(plural(story.criteria.length, 'criterion', 'criteria'));
  return facts;
}

/** What a change does to the ticket it names, each part a few words. */
export function changeFacts(change: PlanChange): string[] {
  const facts: string[] = [];
  if (change.title !== undefined) facts.push(`retitled “${change.title}”`);
  if (change.points !== undefined) facts.push(plural(change.points, 'point'));
  if (change.labels.length > 0) facts.push(`labelled ${change.labels.join(', ')}`);
  if (change.criteria.length > 0) {
    facts.push(`${plural(change.criteria.length, 'criterion', 'criteria')} added`);
  }
  if (change.description !== undefined) facts.push('a new description');
  return facts;
}

/** How much a plan holds, as the picker and the header say it. */
export function holds(summary: Pick<PlanSummary, 'epics' | 'stories' | 'changes' | 'obsolete'>) {
  const parts = [
    summary.epics > 0 ? plural(summary.epics, 'epic') : '',
    summary.stories > 0 ? plural(summary.stories, 'story', 'stories') : '',
    summary.changes > 0 ? plural(summary.changes, 'change') : '',
    summary.obsolete > 0 ? `${summary.obsolete} obsolete` : '',
  ].filter((part) => part !== '');
  return parts.length === 0 ? 'nothing kept' : parts.join(', ');
}

export function statusWord(status: Plan['status']): string {
  return status === 'review'
    ? 'Waiting for review'
    : status === 'applied'
      ? 'Applied'
      : 'Discarded';
}

/** The plan a person most likely came for: the newest waiting for review, else the newest. */
export function firstPlan(plans: readonly PlanSummary[]): PlanSummary | undefined {
  return plans.find((plan) => plan.status === 'review') ?? plans[0];
}

/** What the toast says once a plan is on the board. */
export function appliedMessage(applied: PlanApplied): string {
  const parts = [
    applied.created.length > 0 ? plural(applied.created.length, 'new ticket') : '',
    applied.changed.length > 0 ? `${applied.changed.length} changed` : '',
    applied.archived.length > 0 ? `${applied.archived.length} archived` : '',
    applied.sprints.length > 0 ? plural(applied.sprints.length, 'sprint') : '',
  ].filter((part) => part !== '');
  return parts.length === 0 ? 'Applied the plan.' : `Applied the plan: ${parts.join(', ')}.`;
}

// -----------------------------------------------------------------------------------------
// Editing one item
// -----------------------------------------------------------------------------------------

export type ItemKind = 'epic' | 'story' | 'change' | 'obsolete';

/** What each kind of item can have changed from the page, as `plan.edit` names it. */
export const EDITABLE: Readonly<Record<ItemKind, readonly string[]>> = {
  epic: ['title', 'description', 'labels'],
  story: [
    'title',
    'type',
    'points',
    'priority',
    'epic',
    'sprint',
    'depends_on',
    'labels',
    'description',
    'criteria',
  ],
  change: ['title', 'points', 'labels', 'description', 'criteria', 'reason'],
  obsolete: ['reason'],
};

/** The form's text, field by field. */
export type ItemForm = Record<string, string>;

/** Labels and refs as typed: split at commas and spaces. */
export function wordsOf(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((word) => word.trim())
    .filter((word) => word !== '');
}

/** The item as the form starts it. */
export function formOf(kind: ItemKind, item: object): ItemForm {
  const fields = item as Record<string, unknown>;
  const form: ItemForm = {};
  for (const name of EDITABLE[kind]) {
    const value = fields[name];
    if (Array.isArray(value)) form[name] = value.join(name === 'criteria' ? '\n' : ', ');
    else form[name] = value === undefined ? '' : String(value);
  }
  return form;
}

/** A field's value as `plan.edit` takes it; `null` clears it, `undefined` leaves it alone. */
function sentOf(kind: ItemKind, name: string, text: string): unknown {
  switch (name) {
    case 'labels':
    case 'depends_on':
      return wordsOf(text);
    case 'criteria':
      return typedCriteria(text);
    case 'points':
    case 'sprint':
      return text.trim() === '' ? null : Number(text);
    case 'epic':
      return text.trim() === '' ? null : text.trim();
    case 'title':
    case 'description':
      // A change leaves the ticket's own title and description be until it is given one.
      return kind === 'change' && text.trim() === '' ? undefined : text.trim();
    default:
      return text.trim();
  }
}

/** Only what the form changed, as `plan.edit` takes it: nothing when nothing changed. */
export function editOf(kind: ItemKind, item: object, form: ItemForm): Record<string, unknown> {
  const before = formOf(kind, item);
  const edit: Record<string, unknown> = {};
  for (const name of EDITABLE[kind]) {
    const was = sentOf(kind, name, before[name] ?? '');
    const now = sentOf(kind, name, form[name] ?? '');
    if (now === undefined) continue;
    if (JSON.stringify(was) !== JSON.stringify(now)) edit[name] = now;
  }
  return edit;
}

/**
 * The plan as it reads once one item is kept or left out, shown while `plan.edit` saves it, so
 * the box a person ticked stays as they left it rather than springing back until the answer.
 */
export function withSkip(plan: Plan, name: string, skip: boolean): Plan {
  const mark = <T extends { skip: boolean }>(items: readonly T[], nameOf: (item: T) => string) =>
    items.map((item) => (nameOf(item) === name ? { ...item, skip } : item));
  return {
    ...plan,
    epics: mark(plan.epics, (epic) => epic.ref),
    stories: mark(plan.stories, (story) => story.ref),
    changes: mark(plan.changes, (change) => change.id),
    obsolete: mark(plan.obsolete, (item) => item.id),
  };
}

/** A story's or an epic's ref, or the id of a ticket a change or an obsolete mark names. */
export function itemName(kind: ItemKind, item: PlanEpic | PlanStory | PlanChange | { id: string }) {
  return kind === 'epic' || kind === 'story'
    ? (item as PlanEpic | PlanStory).ref
    : (item as { id: string }).id;
}
