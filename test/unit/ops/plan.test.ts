/**
 * Plans (D10, D-120): an agent proposes one, a person reviews, edits and applies it. A plan is
 * kept on the machine that made it until it is applied, and applying puts it on the board as
 * one change, which one undo takes back.
 */
import { describe, expect, it } from 'vitest';
import { planKey } from '../../../library/model/plan.js';
import { activityUndo } from '../../../library/ops/activity.js';
import { execute } from '../../../library/ops/engine.js';
import {
  planApply,
  planDiscard,
  planEdit,
  planList,
  planPropose,
  planShow,
} from '../../../library/ops/plan.js';
import { sprintList } from '../../../library/ops/sprints.js';
import { ticketArchive } from '../../../library/ops/tickets.js';
import { AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';

/** Sign-in is on the board already; the plan builds the account page on it. */
const ACCOUNTS = {
  summary: 'Builds the account page on top of sign-in, then lets people change their email.',
  epics: [{ ref: 'E1', title: 'Accounts', labels: ['accounts'] }],
  stories: [
    {
      ref: 'S1',
      title: 'Change the email on the account',
      epic: 'E1',
      points: 3,
      depends_on: ['S2'],
      sprint: 2,
      criteria: ['A confirmation link goes to the new address'],
    },
    {
      ref: 'S2',
      title: 'Show the account page',
      epic: 'E1',
      points: 2,
      priority: 'p1',
      labels: ['web'],
      depends_on: ['GEN-1'],
      sprint: 1,
      criteria: ['A signed-in person sees their email on /account'],
    },
    { ref: 'S3', title: 'Sign in with a passkey', type: 'spike', epic: 'GEN-2' },
  ],
  sprints: [
    { name: 'Account page', goal: 'People see their account.' },
    { name: 'Email changes' },
    { name: 'Nothing yet' },
  ],
  changes: [
    {
      id: 'GEN-1',
      points: 5,
      labels: ['auth'],
      description: 'Sign in with a link sent by email.',
      criteria: ['The link works once'],
      reason: 'The idea says links, so it is bigger than it looked.',
    },
  ],
  obsolete: [{ id: 'GEN-3', reason: 'The idea signs in with links, not passwords.' }],
  risks: ['Email delivery is slow on the free plan.'],
  questions: ['Do people keep the old address for a week?'],
};

async function seeded(): Promise<TestBoard> {
  const board = testBoard();
  await board.create('Sign in with an email link', { description: 'Sign in with a password.' });
  await board.create('Sign-in', { type: 'epic' });
  await board.create('Reset a password');
  return board;
}

async function proposed(board: TestBoard, input: Record<string, unknown> = {}) {
  return (await board.run(planPropose, AGENT, { ...ACCOUNTS, ...input })).value.plan;
}

describe('plan.propose', () => {
  it('keeps the plan on this machine for review, and leaves the board alone', async () => {
    const board = await seeded();
    const before = board.storage.snapshot();
    const events = (await board.events()).length;
    const plan = await proposed(board);
    expect(plan).toMatchObject({
      v: 1,
      status: 'review',
      by: AGENT,
      created: expect.stringMatching(/Z$/),
      summary: ACCOUNTS.summary,
    });
    expect(plan.stories[2]).toMatchObject({ type: 'spike', priority: 'p2', skip: false });
    expect(board.storage.snapshot()).toEqual(before);
    expect(await board.events()).toHaveLength(events);
    expect(await board.local.get(planKey(plan.id))).toContain(`"id": "${plan.id}"`);
  });

  it('refuses a plan with problems, names every one, and saves nothing', async () => {
    const board = await seeded();
    const refused = await board.refuse(planPropose, AGENT, {
      ...ACCOUNTS,
      stories: [
        { ref: 'S1', title: 'One', depends_on: ['S2'] },
        { ref: 'S2', title: 'Two', depends_on: ['S1'], epic: 'GEN-9' },
      ],
    });
    expect(refused.code).toBe('PLAN_PROBLEMS');
    expect(refused.message).toBe(
      'The plan has 2 problems: (1) S2 is under GEN-9, which is neither in the plan nor on the board. (2) The stories wait for each other in a circle: S1 → S2 → S1.',
    );
    expect(refused.hint).toContain('nothing was saved');
    expect(refused.details?.problems).toHaveLength(2);
    expect(await board.local.keys('plans')).toEqual([]);
  });

  it('is offered to agents in their sessions, and not at the terminal', () => {
    expect(planPropose.callers).toContain('agent');
    expect(planPropose.doors).toContain('mcp');
    expect(planPropose.doors).not.toContain('cli');
    for (const operation of [planShow, planList, planEdit, planDiscard]) {
      expect(operation.doors, operation.name).not.toContain('mcp');
    }
    // A planning chat applies the plan the person agreed to, with their words (D-173).
    expect(planApply.doors).toContain('mcp');
    for (const operation of [planEdit, planDiscard, planApply]) {
      expect(operation.callers, operation.name).toEqual(['person', 'agent']);
    }
  });
});

describe('plan.show and plan.list', () => {
  it('show the newest plan in review, by any start of its id, with the tickets it names', async () => {
    const board = await seeded();
    const first = await proposed(board);
    const second = await proposed(board, { summary: 'The same, said again.' });
    const shown = (await board.run(planShow, PERSON, {})).value;
    expect(shown.plan.id).toBe(second.id);
    expect(shown.problems).toEqual([]);
    expect(shown.tickets).toEqual({
      'GEN-1': { title: 'Sign in with an email link', status: 'todo', type: 'task' },
      'GEN-2': { title: 'Sign-in', status: 'todo', type: 'epic' },
      'GEN-3': { title: 'Reset a password', status: 'todo', type: 'task' },
    });
    const byStart = await board.run(planShow, PERSON, { id: first.id.slice(0, 20).toLowerCase() });
    expect(byStart.value.plan.id).toBe(first.id);
  });

  it('refuses an id two plans start with, and one no plan has', async () => {
    const board = await seeded();
    const first = await proposed(board);
    await proposed(board);
    // Ids made a second apart share their first characters.
    const shared = await board.refuse(planShow, PERSON, { id: first.id.slice(0, 6) });
    expect(shared.code).toBe('INVALID_INPUT');
    expect(shared.message).toContain("is the start of 2 plans' ids");
    const none = await board.refuse(planShow, PERSON, { id: 'ZZZZZZZZ' });
    expect(none).toMatchObject({
      code: 'NO_PLAN',
      message: 'There is no plan ZZZZZZZZ on this machine.',
    });
  });

  it('say there is nothing to show before any plan, and on a machine without plans', async () => {
    const board = await seeded();
    expect((await board.refuse(planShow, PERSON, {})).code).toBe('NO_PLAN');
    expect((await board.run(planList, PERSON, {})).value.plans).toEqual([]);
    const { local: _local, ...elsewhere } = board.session;
    expect((await execute(planList, elsewhere, PERSON, {})).value.plans).toEqual([]);
    await expect(execute(planShow, elsewhere, PERSON, {})).rejects.toMatchObject({
      code: 'NO_PLAN',
      hint: 'Review and apply a plan on the machine where `clara plan` ran.',
    });
  });

  it('list newest first with what each holds, by status, and warn of a file it cannot read', async () => {
    const board = await seeded();
    const first = await proposed(board);
    const second = await proposed(board);
    await board.run(planEdit, PERSON, { id: second.id, item: 'S3', skip: true });
    await board.run(planDiscard, PERSON, { id: first.id });
    await board.local.set('plans/01J9ZK3V0QF3M7S9W2X4Y6Z8A0.json', '{ "v": 1');
    const all = await board.run(planList, PERSON, {});
    expect(all.value.plans.map((plan) => [plan.id, plan.status, plan.stories])).toEqual([
      [second.id, 'review', 2],
      [first.id, 'discarded', 3],
    ]);
    expect(all.value.plans[0]).toMatchObject({ epics: 1, changes: 1, obsolete: 1, by: AGENT });
    expect(all.warnings).toEqual([
      '.clara/.local/plans/01J9ZK3V0QF3M7S9W2X4Y6Z8A0.json cannot be read as a plan, so it is left out.',
    ]);
    const discarded = await board.run(planList, PERSON, { status: 'discarded' });
    expect(discarded.value.plans.map((plan) => plan.id)).toEqual([first.id]);
  });
});

describe('plan.edit', () => {
  it('changes one item, clears with null, and says what still stops it', async () => {
    const board = await seeded();
    await proposed(board);
    const { value } = await board.run(planEdit, PERSON, {
      item: 's1',
      title: 'Change the email address',
      points: null,
      sprint: null,
      depends_on: ['S1'],
    });
    const story = value.plan.stories[0];
    expect(story).toMatchObject({ title: 'Change the email address', depends_on: ['S1'] });
    expect(story?.points).toBeUndefined();
    expect(story?.sprint).toBeUndefined();
    // The edit is saved, problems and all: a plan in review is the person's to finish.
    expect(value.problems).toEqual(['S1 waits for itself.']);
    expect((await board.run(planShow, PERSON, {})).value.problems).toEqual([
      'S1 waits for itself.',
    ]);
  });

  it('edits a change and an obsolete ticket by the ticket id, and leaves items out', async () => {
    const board = await seeded();
    await proposed(board);
    await board.run(planEdit, PERSON, { item: 'gen-1', points: 8 });
    await board.run(planEdit, PERSON, { item: 'GEN-3', skip: true });
    const { plan } = (await board.run(planShow, PERSON, {})).value;
    expect(plan.changes[0]?.points).toBe(8);
    expect(plan.obsolete[0]?.skip).toBe(true);
  });

  it('refuses a field the item does not have, nothing to change, and an item not there', async () => {
    const board = await seeded();
    await proposed(board);
    const field = await board.refuse(planEdit, PERSON, { item: 'E1', points: 3 });
    expect(field).toMatchObject({
      code: 'INVALID_INPUT',
      message: 'E1 has no points to change.',
      hint: 'For an epic, change skip, title, description, labels.',
    });
    const obsolete = await board.refuse(planEdit, PERSON, { item: 'GEN-3', title: 'New' });
    expect(obsolete.message).toBe('GEN-3, marked obsolete, has no title to change.');
    const nothing = await board.refuse(planEdit, PERSON, { item: 'S1' });
    expect(nothing.message).toBe('Nothing to change on S1.');
    const missing = await board.refuse(planEdit, PERSON, { item: 'S9', skip: true });
    expect(missing).toMatchObject({ code: 'NOT_FOUND', message: 'The plan has no item S9.' });
    expect(missing.hint).toContain('Its epics and stories are E1, S1, S2, S3');
  });

  it('is open to an agent running the board for a person (D-157)', async () => {
    const board = await seeded();
    await proposed(board);
    await board.run(planEdit, AGENT, { item: 'S1', points: 1 });
  });
});

describe('plan.discard', () => {
  it('sets a plan aside once, and changes nothing the second time', async () => {
    const board = await seeded();
    const plan = await proposed(board);
    const first = await board.run(planDiscard, PERSON, {});
    expect(first.value).toMatchObject({ changed: true, plan: { status: 'discarded' } });
    expect(first.value.plan.discarded).toEqual({ ts: expect.any(String), by: PERSON });
    const again = await board.run(planDiscard, PERSON, { id: plan.id });
    expect(again.value.changed).toBe(false);
    const edit = await board.refuse(planEdit, PERSON, { id: plan.id, item: 'S1', points: 1 });
    expect(edit).toMatchObject({
      code: 'PLAN_STATUS',
      message: `The plan ${plan.id} is discarded, so it cannot be edited.`,
    });
    expect((await board.refuse(planApply, PERSON, { id: plan.id })).code).toBe('PLAN_STATUS');
  });
});

describe('plan.apply', () => {
  it('puts the plan on the board as one change, in an order that holds', async () => {
    const board = await seeded();
    const plan = await proposed(board);
    const { value, events } = await board.run(planApply, PERSON, {});

    // Only the sprints that hold kept stories, then the epic, then the stories by what they
    // wait for.
    expect(value.sprints).toEqual(['S1', 'S2']);
    expect(value.created).toEqual(['GEN-4', 'GEN-5', 'GEN-6', 'GEN-7']);
    expect(value.changed).toEqual(['GEN-1']);
    expect(value.archived).toEqual(['GEN-3']);
    const sprints = (await board.run(sprintList, PERSON, {})).value.sprints;
    expect(sprints.map((sprint) => [sprint.id, sprint.name, sprint.goal])).toEqual([
      ['S1', 'Account page', 'People see their account.'],
      ['S2', 'Email changes', undefined],
    ]);

    const epic = await board.ticket('GEN-4');
    expect(epic).toMatchObject({ type: 'epic', title: 'Accounts', labels: ['accounts'] });
    const page = await board.ticket('GEN-5');
    expect(page).toMatchObject({
      title: 'Show the account page',
      epic: 'GEN-4',
      depends_on: ['GEN-1'],
      sprint: 'S1',
      points: 2,
      priority: 'p1',
      labels: ['web'],
      status: 'todo',
    });
    expect(page.body).toContain('- [ ] A signed-in person sees their email on /account');
    expect(await board.ticket('GEN-6')).toMatchObject({
      title: 'Change the email on the account',
      depends_on: ['GEN-5'],
      sprint: 'S2',
    });
    expect(await board.ticket('GEN-7')).toMatchObject({ type: 'spike', epic: 'GEN-2' });
    expect((await board.ticket('GEN-7')).sprint).toBeUndefined();

    const changed = await board.ticket('GEN-1');
    expect(changed).toMatchObject({ points: 5, labels: ['auth'] });
    expect(changed.body).toMatch(/^Sign in with a link sent by email\./);
    expect(changed.body).toContain('- [ ] The link works once');
    expect((await board.board()).archived.has('GEN-3')).toBe(true);

    // One change: the plan's event closes it, and names everything it did.
    expect(events.at(-1)).toMatchObject({
      kind: 'plan_applied',
      actor: PERSON,
      data: {
        plan: plan.id,
        created: value.created,
        changed: ['GEN-1'],
        archived: ['GEN-3'],
        sprints: ['S1', 'S2'],
      },
    });
    // 2 sprints, 4 tickets, 1 change (a refine), 1 archive and the plan's own event.
    expect(events.map((event) => event.kind)).toEqual([
      'sprint_created',
      'sprint_created',
      'created',
      'created',
      'created',
      'created',
      // GEN-1 was written by hand, so rewording it refines it and keeps the original.
      'refined',
      'archived',
      'plan_applied',
    ]);

    // The plan records what each ref became, after the commit.
    const shown = (await board.run(planShow, PERSON, { id: plan.id })).value;
    expect(shown.plan.status).toBe('applied');
    expect(shown.plan.applied).toMatchObject({
      by: PERSON,
      tickets: { E1: 'GEN-4', S2: 'GEN-5', S1: 'GEN-6', S3: 'GEN-7' },
      sprints: ['S1', 'S2'],
    });
    expect(shown.problems).toEqual([]);
  });

  it('writes a phase note for each sprint it made, linking its tickets (D-171)', async () => {
    const board = await seeded();
    await proposed(board);
    await board.run(planApply, PERSON, {});
    const files = board.storage.snapshot();
    const phases = Object.keys(files).filter((path) => path.startsWith('phases/'));
    expect(phases.sort()).toEqual(['phases/S1-account-page.md', 'phases/S2-email-changes.md']);
    const first = files['phases/S1-account-page.md'] as string;
    expect(first).toContain('worked as sprint [[S1]]');
    expect(first).toContain('**Goal:** People see their account.');
    expect(first).toContain('- [[GEN-5]] Show the account page');
    expect(first).not.toContain('GEN-6');
    expect(files['log.md']).toContain('phase | Email changes');
  });

  it('is applied by an agent only with the words in which a person said to (D-173)', async () => {
    const board = await seeded();
    await proposed(board);
    const refused = await board.refuse(planApply, AGENT, {});
    expect(refused.code).toBe('INVALID_INPUT');
    expect(refused.message).toBe('An agent applies a plan only when a person said to.');
    expect((await board.board()).tickets.has('GEN-5')).toBe(false);
    const { events } = await board.run(planApply, AGENT, { said: 'Yes, apply it.' });
    const applied = events.find((event) => event.kind === 'plan_applied');
    expect(applied?.actor).toBe(AGENT);
    expect(applied?.data?.said).toBe('Yes, apply it.');
    expect((await board.board()).tickets.has('GEN-5')).toBe(true);
  });

  it('keeps what a person first wrote when it rewords their ticket, as `clara refine` does', async () => {
    const board = await seeded();
    await proposed(board);
    const { events } = await board.run(planApply, PERSON, {});
    const ticket = await board.ticket('GEN-1');
    expect(ticket.refined).toEqual(expect.stringMatching(/Z$/));
    expect(ticket.body).toContain('Sign in with a link sent by email.');
    expect(ticket.body).toMatch(/## Original[\s\S]*Sign in with a password\./);
    expect(events.some((event) => event.kind === 'refined' && event.ticket === 'GEN-1')).toBe(true);
  });

  it('puts new tickets in the backlog when asked, and leaves the sprints out', async () => {
    const board = await seeded();
    await proposed(board);
    const { value } = await board.run(planApply, PERSON, { status: 'backlog', sprints: false });
    expect(value.sprints).toEqual([]);
    expect((await board.run(sprintList, PERSON, {})).value.sprints).toEqual([]);
    for (const id of value.created) {
      const ticket = await board.ticket(id);
      expect(ticket.status, id).toBe('backlog');
      expect(ticket.sprint, id).toBeUndefined();
    }
  });

  it('gives each new ticket the model and effort the planner suggested, as edited (D-158)', async () => {
    const board = await seeded();
    const stories = ACCOUNTS.stories.map((story) =>
      story.ref === 'S1' ? { ...story, model: 'sonnet', effort: 'xhigh' } : story,
    );
    await proposed(board, { stories });
    await board.run(planEdit, PERSON, { item: 'S2', model: 'haiku', effort: 'low' });
    await board.run(planEdit, PERSON, { item: 'S1', effort: null });
    const { value } = await board.run(planApply, PERSON, {});
    const made = await Promise.all(value.created.map((id) => board.ticket(id)));
    const byTitle = new Map(made.map((ticket) => [ticket.title, ticket]));
    expect(byTitle.get('Change the email on the account')).toMatchObject({ model: 'sonnet' });
    expect(byTitle.get('Change the email on the account')?.effort).toBeUndefined();
    expect(byTitle.get('Show the account page')).toMatchObject({ model: 'haiku', effort: 'low' });
    expect(byTitle.get('Sign in with a passkey')?.model).toBeUndefined();
    expect((await board.refuse(planEdit, PERSON, { item: 'S3', effort: 'huge' })).code).toBe(
      'INVALID_INPUT',
    );
  });

  it('leaves out what a person left out', async () => {
    const board = await seeded();
    await proposed(board);
    await board.run(planEdit, PERSON, { item: 'S1', skip: true });
    await board.run(planEdit, PERSON, { item: 'GEN-1', skip: true });
    await board.run(planEdit, PERSON, { item: 'GEN-3', skip: true });
    const { value } = await board.run(planApply, PERSON, {});
    expect(value).toMatchObject({ sprints: ['S1'], changed: [], archived: [] });
    expect(value.created).toHaveLength(3);
    expect((await board.ticket('GEN-1')).points).toBeUndefined();
  });

  it('refuses a plan the board has moved away from, with every problem', async () => {
    const board = await seeded();
    await proposed(board);
    await board.run(ticketArchive, PERSON, { id: 'GEN-3' });
    const refused = await board.refuse(planApply, PERSON, {});
    expect(refused).toMatchObject({
      code: 'PLAN_PROBLEMS',
      message: 'The plan has a problem: GEN-3 is archived already.',
      hint: 'Fix each one with `clara plan edit`, then apply it again.',
    });
    await board.run(planEdit, PERSON, { item: 'GEN-3', skip: true });
    expect((await board.run(planApply, PERSON, {})).value.archived).toEqual([]);
  });

  it('applies a plan once, and again after an undo took it off the board', async () => {
    const board = await seeded();
    const plan = await proposed(board);
    const applied = await board.run(planApply, PERSON, {});
    const twice = await board.refuse(planApply, PERSON, { id: plan.id });
    expect(twice).toMatchObject({
      code: 'PLAN_STATUS',
      message: `The plan ${plan.id} is applied, so it cannot be applied.`,
    });
    expect((await board.refuse(planDiscard, PERSON, { id: plan.id })).code).toBe('PLAN_STATUS');

    const undone = await board.run(activityUndo, PERSON, {});
    // One undo takes back everything the apply did.
    expect(undone.value).toMatchObject({ op: 'plan.apply', events: applied.events.length });
    // Back to the three tickets it started from, none archived.
    expect([...(await board.board()).tickets.keys()].sort()).toEqual(['GEN-1', 'GEN-2', 'GEN-3']);
    expect((await board.board()).archived.size).toBe(0);
    // The log says it is off the board, so it is in review again.
    const listed = (await board.run(planList, PERSON, {})).value.plans;
    expect(listed.map((each) => each.status)).toEqual(['review']);
    expect((await board.run(planShow, PERSON, {})).value.plan.applied).toBeUndefined();

    const again = await board.run(planApply, PERSON, {});
    // A number once given out is never given again, undone or not.
    expect(again.value.created).toEqual(['GEN-8', 'GEN-9', 'GEN-10', 'GEN-11']);
    expect((await board.run(planShow, PERSON, { id: plan.id })).value.plan.status).toBe('applied');
  });

  it('trusts the log over a plan file the commit outran', async () => {
    const board = await seeded();
    const plan = await proposed(board);
    const text = await board.local.get(planKey(plan.id));
    const applied = (await board.run(planApply, PERSON, {})).value.plan.applied;
    // The file as it was before the apply wrote it: the board has the plan, the file says
    // review.
    await board.local.set(planKey(plan.id), text);
    const refused = await board.refuse(planApply, PERSON, { id: plan.id });
    expect(refused).toMatchObject({
      code: 'PLAN_STATUS',
      message: `The plan ${plan.id} is applied, so it cannot be applied.`,
    });
    // Every other door reads it as applied too, with the tickets the log says each ref became.
    const listed = (await board.run(planList, PERSON, {})).value.plans;
    expect(listed.map((each) => each.status)).toEqual(['applied']);
    const shown = (await board.run(planShow, PERSON, { id: plan.id })).value.plan;
    expect(shown.status).toBe('applied');
    expect(shown.applied).toEqual(applied);
    expect(Object.keys(shown.applied?.tickets ?? {}).sort()).toEqual(['E1', 'S1', 'S2', 'S3']);
    const edit = await board.refuse(planEdit, PERSON, { id: plan.id, item: 'S3', skip: true });
    const discard = await board.refuse(planDiscard, PERSON, { id: plan.id });
    for (const refusal of [edit, discard]) {
      expect(refusal).toMatchObject({
        code: 'PLAN_STATUS',
        message: expect.stringContaining('is applied'),
      });
    }
    // Nothing touched the file: it still says review, and the log still decides.
    expect(await board.local.get(planKey(plan.id))).toBe(text);
  });
});

/**
 * Makes the plan's file change under the next `times` saves, as another window saving it in
 * between would: each save finds the file it read gone.
 */
function changeUnderSaves(board: TestBoard, times: number): void {
  const swap = board.local.swap.bind(board.local);
  let left = times;
  board.local.swap = async (key, expected, value) => {
    if (left > 0 && key.startsWith('plans/')) {
      left--;
      await board.local.set(key, `${(await board.local.get(key)) ?? ''} `);
    }
    return swap(key, expected, value);
  };
}

describe('saving a plan another window is saving', () => {
  it('reads again and saves the edit when the file changed once in between', async () => {
    const board = await seeded();
    await proposed(board);
    changeUnderSaves(board, 1);
    const { value } = await board.run(planEdit, PERSON, { item: 'S3', skip: true });
    expect(value.plan.stories[2]?.skip).toBe(true);
    expect((await board.run(planShow, PERSON, {})).value.plan.stories[2]?.skip).toBe(true);
  });

  it('gives up on an edit after three tries, and says to try again', async () => {
    const board = await seeded();
    await proposed(board);
    changeUnderSaves(board, 3);
    expect(await board.refuse(planEdit, PERSON, { item: 'S3', skip: true })).toMatchObject({
      code: 'CONFLICT',
      message: 'The plan keeps changing while this edit is saved.',
      hint: 'Try again.',
    });
    expect((await board.run(planShow, PERSON, {})).value.plan.stories[2]?.skip).toBe(false);
  });

  it('refuses a discard when the file changed in between, and leaves the plan in review', async () => {
    const board = await seeded();
    await proposed(board);
    changeUnderSaves(board, 1);
    expect(await board.refuse(planDiscard, PERSON, {})).toMatchObject({
      code: 'CONFLICT',
      message: 'The plan changed while it was being discarded.',
    });
    expect((await board.run(planShow, PERSON, {})).value.plan.status).toBe('review');
  });
});
