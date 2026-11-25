import { describe, expect, it } from 'vitest';
import { sprintCreate, sprintStart } from '../../../library/ops/sprints.js';
import {
  ticketArchive,
  ticketAssign,
  ticketCreate,
  ticketGet,
  ticketLink,
  ticketList,
  ticketNext,
  ticketRank,
  ticketRestore,
  ticketUnlink,
  ticketUpdate,
} from '../../../library/ops/tickets.js';
import { ticketCheckpoint, ticketClaim, ticketMove } from '../../../library/ops/workflow.js';
import { AGENT, OTHER_AGENT, OTHER_PERSON, PERSON, testBoard } from '../../helpers/board.js';

describe('ticket.create', () => {
  it('gives the next id, puts it at the end of its column and logs it', async () => {
    const board = testBoard();
    const first = await board.create('Add email sign-in', { points: 3, labels: ['auth', 'auth'] });
    const second = await board.create('Rate-limit the login form', { type: 'bug', priority: 'p1' });
    expect([first, second]).toEqual(['GEN-1', 'GEN-2']);

    const ticket = await board.ticket(first);
    expect(ticket).toMatchObject({
      status: 'todo',
      type: 'task',
      priority: 'p2',
      points: 3,
      labels: ['auth'],
    });
    expect((await board.ticket(second)).rank > ticket.rank).toBe(true);
    const [created] = await board.events();
    expect(created).toMatchObject({
      actor: PERSON,
      kind: 'created',
      ticket: first,
      data: { title: 'Add email sign-in', type: 'task', status: 'todo', priority: 'p2', points: 3 },
    });
  });

  it('puts what an agent creates in the backlog, for a person to triage', async () => {
    const board = testBoard();
    const { value } = await board.run(ticketCreate, AGENT, { title: 'Flaky retry test' });
    expect(value.ticket.status).toBe('backlog');
  });

  it('writes acceptance criteria as a checklist under the description', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in', {
      description: 'People sign in with a link sent by email.',
      criteria: ['A link signs you in once', 'Links expire after 15 minutes'],
    });
    const { value } = await board.run(ticketGet, PERSON, { id });
    expect(value.criteria).toEqual([
      { text: 'A link signs you in once', done: false },
      { text: 'Links expire after 15 minutes', done: false },
    ]);
    expect(value.ticket.body).toContain('People sign in with a link sent by email.');
  });

  it('lets an agent assign itself, or anyone else (D-157)', async () => {
    const board = testBoard();
    const own = await board.run(ticketCreate, AGENT, { title: 'Mine', assignee: AGENT });
    expect(own.value.ticket.assignee).toBe(AGENT);
    const yours = await board.run(ticketCreate, AGENT, { title: 'Yours', assignee: PERSON });
    expect(yours.value.ticket.assignee).toBe(PERSON);
  });

  it('checks every reference before writing anything', async () => {
    const board = testBoard();
    const story = await board.create('A story');
    expect((await board.refuse(ticketCreate, PERSON, { title: 'x', epic: story })).code).toBe(
      'INVALID_INPUT',
    );
    expect((await board.refuse(ticketCreate, PERSON, { title: 'x', epic: 'GEN-99' })).code).toBe(
      'NOT_FOUND',
    );
    expect((await board.refuse(ticketCreate, PERSON, { title: 'x', sprint: 'S9' })).code).toBe(
      'NOT_FOUND',
    );
    expect((await board.refuse(ticketCreate, PERSON, { title: 'x', release: 'v9' })).code).toBe(
      'NOT_FOUND',
    );
    expect(
      (await board.refuse(ticketCreate, PERSON, { title: 'x', depends_on: ['GEN-99'] })).code,
    ).toBe('NOT_FOUND');
    expect(board.storage.messages).toHaveLength(1);
  });

  it('never reuses an id, even after a ticket is archived', async () => {
    const board = testBoard();
    const first = await board.create('First');
    await board.run(ticketArchive, PERSON, { id: first });
    expect(await board.create('Second')).toBe('GEN-2');
  });

  it('never takes the number of a ticket file it cannot read', async () => {
    // Regression: a file a merge broke still holds its number, and handing it out again
    // would overwrite it.
    const board = testBoard();
    await board.storage.commit(
      [{ type: 'write', path: 'archive/GEN-4.md', content: '---\ntitle: [unclosed\n---\n' }],
      'a bad merge',
    );
    expect(await board.create('Email links')).toBe('GEN-5');
  });
});

describe('ticket.get', () => {
  it('shows what a ticket waits for and what waits for it', async () => {
    const board = testBoard();
    const schema = await board.create('Design the sessions table');
    const api = await board.create('Session API', { depends_on: [schema] });
    const { value } = await board.run(ticketGet, PERSON, { id: api });
    expect(value).toMatchObject({ archived: false, waiting_for: [schema], blocks: [] });
    const { value: upstream } = await board.run(ticketGet, PERSON, { id: schema });
    expect(upstream.blocks).toEqual([api]);
  });

  it('accepts a lower-case id and finds archived tickets', async () => {
    const board = testBoard();
    const id = await board.create('Old work');
    await board.run(ticketArchive, PERSON, { id });
    const { value } = await board.run(ticketGet, AGENT, { id: id.toLowerCase() });
    expect(value.archived).toBe(true);
  });

  it('reports the progress of an epic', async () => {
    const board = testBoard();
    const epic = await board.create('Sign-in', { type: 'epic' });
    await board.create('Email links', { epic, points: 3 });
    await board.create('Sessions', { epic, points: 5 });
    const { value } = await board.run(ticketGet, PERSON, { id: epic });
    expect(value).toMatchObject({
      progress: { total: 2, done: 0, points: 8, points_done: 0 },
    });
  });

  it('says so when there is no such ticket', async () => {
    const error = await testBoard().refuse(ticketGet, PERSON, { id: 'GEN-404' });
    expect(error.code).toBe('NOT_FOUND');
    expect(error.hint).toContain('clara list');
    expect(error.hint).not.toContain('Did you mean');
  });

  // Regression (CLA-34): the lookups that accept an archived ticket named no near id, so
  // `clara show GEN-11` on a board with GEN-1 only said to list every ticket.
  it('suggests the nearest id, live or archived, at every lookup that takes either', async () => {
    const board = testBoard();
    const live = await board.create('Email sign-in links');
    const old = await board.create('Old sign-in page');
    for (let n = 3; n <= 9; n++) await board.create(`Filler ${n}`);
    await board.run(ticketArchive, PERSON, { id: old });

    const shown = await board.refuse(ticketGet, PERSON, { id: 'GEN-11' });
    expect(shown.code).toBe('NOT_FOUND');
    expect(shown.hint).toBe(
      `Did you mean ${live}? \`clara list --archived\` shows every ticket, archived ones too.`,
    );
    // The archived ticket is a candidate: this lookup would have found it.
    expect((await board.refuse(ticketGet, PERSON, { id: 'GEN-22' })).hint).toContain(
      `Did you mean ${old}?`,
    );
    expect((await board.refuse(ticketRestore, PERSON, { id: 'GEN-22' })).hint).toContain(
      `Did you mean ${old}?`,
    );
    const linked = await board.refuse(ticketLink, PERSON, {
      id: live,
      kind: 'depends_on',
      target: 'GEN-33',
    });
    expect(linked.hint).toContain('Did you mean GEN-3?');
    const created = await board.refuse(ticketCreate, PERSON, {
      title: 'x',
      depends_on: ['GEN-44'],
    });
    expect(created.hint).toContain('Did you mean GEN-4?');
  });
});

describe('ticket.list and ticket.next', () => {
  it('filters with the query language and leaves archived tickets out unless asked', async () => {
    const board = testBoard();
    await board.create('Login bug', { type: 'bug', priority: 'p1' });
    await board.create('Docs', { type: 'chore' });
    const gone = await board.create('Old bug', { type: 'bug' });
    await board.run(ticketArchive, PERSON, { id: gone });

    const bugs = await board.run(ticketList, PERSON, { query: 'type:bug' });
    expect(bugs.value.tickets.map((ticket) => ticket.title)).toEqual(['Login bug']);
    const all = await board.run(ticketList, PERSON, { query: 'type:bug', archived: true });
    expect(all.value.count).toBe(2);
  });

  it('refuses a query it cannot read, and says where', async () => {
    const error = await testBoard().refuse(ticketList, PERSON, { query: 'status:(todo' });
    expect(error.code).toBe('INVALID_QUERY');
  });

  it('offers ready work: todo, unblocked, active sprint first, then priority', async () => {
    const board = testBoard();
    const waiting = await board.create('Needs the schema');
    const schema = await board.create('Schema', { priority: 'p3' });
    await board.run(ticketLink, PERSON, { id: waiting, kind: 'depends_on', target: schema });
    const urgent = await board.create('Urgent', { priority: 'p0' });
    await board.run(sprintCreate, PERSON, { name: 'Week 1' });
    const planned = await board.create('Planned', { sprint: 'S1', priority: 'p3' });
    await board.run(sprintStart, PERSON, { id: 'S1' });

    const { value } = await board.run(ticketNext, AGENT, { limit: 5 });
    expect(value.tickets.map((ticket) => ticket.id)).toEqual([planned, urgent, schema]);
    expect(value.ready).toBe(3);
  });

  it('does not offer work someone else holds', async () => {
    const board = testBoard();
    const id = await board.create('Taken');
    await board.run(ticketAssign, PERSON, { id, assignee: OTHER_AGENT });
    expect((await board.run(ticketNext, AGENT, {})).value.tickets).toEqual([]);
    expect((await board.run(ticketNext, OTHER_AGENT, {})).value.tickets[0]?.id).toBe(id);
  });
});

describe('ticket.update', () => {
  it('changes only the fields given, and null clears one', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in', { points: 5, due: '2026-12-01', labels: ['auth'] });
    const { value } = await board.run(ticketUpdate, PERSON, {
      id,
      title: 'Email sign-in',
      points: null,
      add_labels: ['web'],
      remove_labels: ['auth'],
    });
    expect(value.ticket).toMatchObject({
      title: 'Email sign-in',
      due: '2026-12-01',
      labels: ['web'],
    });
    expect(value.ticket.points).toBeUndefined();
    const events = await board.events();
    expect(events.at(-1)?.data).toEqual({
      fields: ['title', 'points', 'labels'],
      points: null,
      title: 'Email sign-in',
      // What each field was and became (D-161).
      from: { title: 'Sign-in', points: 5 },
      to: { title: 'Email sign-in', points: null },
    });
  });

  it('records the reason given, in the words given (D-161)', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in', { priority: 'p2' });
    await board.run(ticketUpdate, PERSON, { id, priority: 'p0', why: '  The launch needs it.  ' });
    expect((await board.events()).at(-1)?.data).toMatchObject({
      fields: ['priority'],
      from: { priority: 'p2' },
      to: { priority: 'p0' },
      why: 'The launch needs it.',
    });
    expect((await board.refuse(ticketUpdate, PERSON, { id, why: 'x'.repeat(501) })).code).toBe(
      'INVALID_INPUT',
    );
  });

  describe('refining a ticket (D-160)', () => {
    it('keeps the title and text a person wrote in its Original section', async () => {
      const board = testBoard();
      const id = await board.create('fix login thing', { description: 'it breaks sometimes' });
      expect((await board.run(ticketList, PERSON, { query: 'is:raw' })).value.count).toBe(1);
      const { value } = await board.run(ticketUpdate, PERSON, {
        id,
        refine: true,
        title: 'Keep people signed in across restarts',
        body: 'The session cookie is lost on restart.\n\n## Acceptance criteria\n\n- [ ] A restart keeps the session',
        model: 'sonnet',
        effort: 'high',
        why: 'Clearer for the chat that does it',
      });
      expect(value.ticket.refined).toBeDefined();
      expect(value.ticket.body).toContain('## Original');
      expect(value.ticket.body).toContain('> **fix login thing**');
      expect(value.ticket.body).toContain('> it breaks sometimes');
      expect(value.ticket.body).toContain(`before ${PERSON} refined it on `);
      // The quoted original adds no criteria of its own.
      expect((await board.run(ticketGet, PERSON, { id })).value.criteria).toEqual([
        { text: 'A restart keeps the session', done: false },
      ]);
      expect((await board.run(ticketList, PERSON, { query: 'is:raw' })).value.count).toBe(0);
      const refined = (await board.events()).at(-1);
      expect(refined).toMatchObject({
        kind: 'refined',
        data: {
          first: true,
          from: { title: 'fix login thing', model: null, effort: null },
          to: { title: 'Keep people signed in across restarts', model: 'sonnet', effort: 'high' },
          why: 'Clearer for the chat that does it',
        },
      });

      // A second refinement leaves the original as it was.
      const before = value.ticket.body;
      const original = before.slice(before.indexOf('## Original'));
      const again = await board.run(ticketUpdate, PERSON, {
        id,
        refine: true,
        title: 'Keep people signed in after a restart',
      });
      expect(again.value.ticket.body.slice(again.value.ticket.body.indexOf('## Original'))).toBe(
        original,
      );
      expect((await board.events()).at(-1)).toMatchObject({
        kind: 'refined',
        data: { first: false },
      });
    });

    it('is what an agent rewriting a raw ticket does, said or not', async () => {
      const board = testBoard();
      const id = await board.create('make it faster', { description: 'the board is slow' });
      await board.run(ticketUpdate, AGENT, {
        id,
        title: 'Load the board in under a second',
        body: 'Cache parsed files between requests.',
      });
      const ticket = await board.ticket(id);
      expect(ticket.refined).toBeDefined();
      expect(ticket.body).toContain('> **make it faster**');
      expect(ticket.body).toContain('> the board is slow');
      expect((await board.events()).at(-1)?.kind).toBe('refined');
    });

    it('lets nobody change or drop the Original section by editing', async () => {
      const board = testBoard();
      const id = await board.create('rough idea', { description: 'first words' });
      await board.run(ticketUpdate, PERSON, { id, refine: true, body: 'Sharper words.' });
      const body = (await board.ticket(id)).body;
      for (const actor of [PERSON, AGENT]) {
        const forged = await board.refuse(ticketUpdate, actor, {
          id,
          body: body.replace('first words', 'other words'),
        });
        expect(forged.code).toBe('INVALID_INPUT');
        expect(forged.message).toContain('what was first written');
        const dropped = await board.refuse(ticketUpdate, actor, { id, body: 'Sharper words.' });
        expect(dropped.code).toBe('INVALID_INPUT');
      }
      expect((await board.ticket(id)).body).toBe(body);
    });

    it('does not count an epic, a done ticket or one with criteria as raw', async () => {
      const board = testBoard();
      await board.create('Auth', { type: 'epic' });
      await board.create('Has criteria', { criteria: ['It works'] });
      const done = await board.create('Finished');
      await board.run(ticketMove, PERSON, { id: done, to: 'done' });
      const raw = await board.create('Just an idea');
      const listed = await board.run(ticketList, PERSON, { query: 'is:raw' });
      expect(listed.value.tickets.map((ticket) => ticket.id)).toEqual([raw]);
    });
  });

  it('refuses a body edited from an older text, so a newer change is not lost', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in', { description: 'Email links.' });
    const started = (await board.ticket(id)).body;
    const mine = await board.run(ticketUpdate, PERSON, {
      id,
      body: 'Email links, valid for fifteen minutes.',
      base: started,
    });
    expect(mine.value.ticket.body).toBe('Email links, valid for fifteen minutes.');
    // Someone else started from the same text and saves after.
    const stale = await board.refuse(ticketUpdate, OTHER_PERSON, {
      id,
      body: 'Magic links.',
      base: started,
    });
    expect(stale.code).toBe('STALE_EDIT');
    expect((await board.ticket(id)).body).toBe('Email links, valid for fifteen minutes.');
    // Nothing else in the same edit is saved either.
    await board.refuse(ticketUpdate, OTHER_PERSON, { id, title: 'Links', base: started });
    expect((await board.ticket(id)).title).toBe('Sign-in');
  });

  it('records sprint changes so the burndown can replay them', async () => {
    const board = testBoard();
    await board.run(sprintCreate, PERSON, {});
    const id = await board.create('Sign-in');
    await board.run(ticketUpdate, PERSON, { id, sprint: 'S1' });
    await board.run(ticketUpdate, PERSON, { id, sprint: null });
    const data = (await board.events()).slice(-2).map((event) => event.data);
    expect(data).toEqual([
      { fields: ['sprint'], sprint: 'S1', from: { sprint: null }, to: { sprint: 'S1' } },
      { fields: ['sprint'], sprint: null, from: { sprint: 'S1' }, to: { sprint: null } },
    ]);
  });

  it('only turns work that has not started into an epic', async () => {
    const board = testBoard();
    const id = await board.create('Started');
    await board.run(ticketClaim, AGENT, { id });
    expect((await board.refuse(ticketUpdate, PERSON, { id, type: 'epic' })).code).toBe(
      'INVALID_INPUT',
    );
  });

  it('keeps an epic with tickets in it an epic', async () => {
    const board = testBoard();
    const epic = await board.create('Sign-in', { type: 'epic' });
    await board.create('Email links', { epic });
    const error = await board.refuse(ticketUpdate, PERSON, { id: epic, type: 'story' });
    expect(error.message).toContain('epic with tickets');
  });

  it('refuses a parent loop', async () => {
    const board = testBoard();
    const a = await board.create('A');
    const b = await board.create('B', { parent: a });
    expect((await board.refuse(ticketUpdate, PERSON, { id: a, parent: b })).code).toBe(
      'HIERARCHY_CYCLE',
    );
  });

  it('refuses a ticket in a closed sprint', async () => {
    const board = testBoard();
    await board.run(sprintCreate, PERSON, {});
    await board.run(sprintStart, PERSON, { id: 'S1' });
    const { sprintClose } = await import('../../../library/ops/sprints.js');
    await board.run(sprintClose, PERSON, {});
    const id = await board.create('Late');
    expect((await board.refuse(ticketUpdate, PERSON, { id, sprint: 'S1' })).code).toBe(
      'SPRINT_STATUS',
    );
  });

  describe('the branch and pull request an agent names', () => {
    it('are only for a ticket the agent holds and is working on, as they say what approving lands', async () => {
      const board = testBoard();
      const id = await board.create('Sign-in');
      const free = await board.refuse(ticketUpdate, AGENT, { id, branch: 'clara/APP-9-x' });
      expect(free.code).toBe('NOT_HOLDER');
      expect(free.message).toBe(
        `agent:claude does not hold ${id}, so it cannot change the branch approving it lands.`,
      );
      await board.run(ticketClaim, OTHER_AGENT, { id });
      const held = await board.refuse(ticketUpdate, AGENT, {
        id,
        pr: 'https://github.com/acme/app/pull/9',
      });
      expect(held.code).toBe('NOT_HOLDER');
      expect(held.message).toContain('the pull request approving it lands');
      expect((await board.ticket(id)).branch).toBeUndefined();

      // The holder names its own, until it hands the work in.
      await board.run(ticketUpdate, OTHER_AGENT, { id, branch: 'clara/APP-1-sign-in' });
      expect((await board.ticket(id)).branch).toBe('clara/APP-1-sign-in');
      await board.run(ticketMove, PERSON, { id, to: 'in_review' });
      const late = await board.refuse(ticketUpdate, OTHER_AGENT, { id, branch: null });
      expect(late.code).toBe('PERSON_ONLY');
      expect(late.message).toContain('is in review');
      // A person may.
      await board.run(ticketUpdate, PERSON, { id, branch: 'feature/sign-in' });
      expect((await board.ticket(id)).branch).toBe('feature/sign-in');
    });
  });

  describe('a body an agent writes', () => {
    const CRITERIA = ['A link signs you in', 'It expires'];
    const body = (description: string) =>
      `${description}\n\n## Acceptance criteria\n\n- [ ] A link signs you in\n- [ ] It expires`;

    it('is for a ticket nobody holds, or one the agent holds, never one another holds', async () => {
      const board = testBoard();
      const id = await board.create('Sign-in', { description: 'Email links.', criteria: CRITERIA });
      await board.run(ticketUpdate, AGENT, { id, body: body('Email links, in plain text.') });
      expect((await board.ticket(id)).body).toBe(body('Email links, in plain text.'));
      await board.run(ticketClaim, OTHER_AGENT, { id });
      const held = await board.refuse(ticketUpdate, AGENT, { id, body: body('Gone.') });
      expect(held.code).toBe('NOT_HOLDER');
      expect((await board.ticket(id)).body).toBe(body('Email links, in plain text.'));
      // Fields other than the body are logged in words and stay open to any agent.
      await board.run(ticketUpdate, AGENT, { id, add_labels: ['auth'] });
    });

    it('rewrites the description and the criteria, and keeps the handoff note', async () => {
      const board = testBoard();
      const id = await board.create('Sign-in', { description: 'Email links.', criteria: CRITERIA });
      await board.run(ticketClaim, AGENT, { id });
      await board.run(ticketCheckpoint, AGENT, { id, handoff: 'Tokens table exists.', done: [1] });
      const now = (await board.ticket(id)).body;
      const rewritten = now.replace('Email links.', 'Email links, valid for fifteen minutes.');
      const { value } = await board.run(ticketUpdate, AGENT, { id, body: rewritten });
      expect(value.ticket.body).toBe(rewritten);

      const sharper = rewritten.replace(
        '- [ ] It expires',
        '- [ ] It expires after fifteen minutes',
      );
      await board.run(ticketUpdate, AGENT, { id, body: sharper });
      expect((await board.ticket(id)).body).toBe(sharper);
      const handoff = sharper.replace('Tokens table exists.', 'Nothing done.');
      expect((await board.refuse(ticketUpdate, AGENT, { id, body: handoff })).code).toBe(
        'INVALID_INPUT',
      );
      expect((await board.ticket(id)).body).toBe(sharper);
    });

    it('stops when the work is handed in', async () => {
      const board = testBoard();
      const id = await board.create('Sign-in', { description: 'Email links.', criteria: CRITERIA });
      await board.run(ticketClaim, AGENT, { id });
      await board.run(ticketMove, PERSON, { id, to: 'in_review' });
      const late = await board.refuse(ticketUpdate, AGENT, { id, body: body('Later.') });
      expect(late.code).toBe('PERSON_ONLY');
      expect(late.message).toContain('is in review');
    });

    it('is not a rule for people, who may change any of it', async () => {
      const board = testBoard();
      const id = await board.create('Sign-in', { description: 'Email links.', criteria: CRITERIA });
      await board.run(ticketClaim, AGENT, { id });
      const { value } = await board.run(ticketUpdate, PERSON, { id, body: 'Rewritten.' });
      expect(value.ticket.body).toBe('Rewritten.');
    });
  });
});

describe('ticket.assign', () => {
  it('assigns and unassigns, recording who had it', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in');
    await board.run(ticketAssign, PERSON, { id, assignee: 'bharat' });
    await board.run(ticketAssign, PERSON, { id, assignee: null });
    const data = (await board.events()).slice(-2).map((event) => event.data);
    expect(data).toEqual([{ assignee: 'bharat' }, { assignee: null, was: 'bharat' }]);
    expect((await board.ticket(id)).assignee).toBeUndefined();
  });

  it('warns when an agent has no profile yet', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in');
    const { warnings } = await board.run(ticketAssign, PERSON, { id, assignee: AGENT });
    expect(warnings).toEqual([
      "There is no profile for agent:claude yet; it will run with its adapter's defaults.",
    ]);
  });

  it('never assigns an epic', async () => {
    const board = testBoard();
    const epic = await board.create('Sign-in', { type: 'epic' });
    expect((await board.refuse(ticketAssign, PERSON, { id: epic, assignee: 'bharat' })).code).toBe(
      'CLAIM_EPIC',
    );
  });

  it('is open to an agent sharing out the work (D-157)', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in');
    await board.run(ticketAssign, AGENT, { id, assignee: OTHER_AGENT });
    expect((await board.ticket(id)).assignee).toBe(OTHER_AGENT);
  });
});

describe('ticket.link and ticket.unlink', () => {
  it('links once, and unlinking a missing link does nothing', async () => {
    const board = testBoard();
    const a = await board.create('A');
    const b = await board.create('B');
    await board.run(ticketLink, AGENT, { id: a, kind: 'relates', target: b });
    const again = await board.run(ticketLink, AGENT, { id: a, kind: 'relates', target: b });
    expect(again.changed).toBe(false);
    expect((await board.ticket(a)).links.relates).toEqual([b]);
    await board.run(ticketUnlink, AGENT, { id: a, kind: 'relates', target: b });
    const missing = await board.run(ticketUnlink, AGENT, { id: a, kind: 'relates', target: b });
    expect(missing.changed).toBe(false);
  });

  it('refuses dependency loops of any length, and self-links', async () => {
    const board = testBoard();
    const a = await board.create('A');
    const b = await board.create('B', { depends_on: [a] });
    const c = await board.create('C', { depends_on: [b] });
    expect(
      (await board.refuse(ticketLink, PERSON, { id: a, kind: 'depends_on', target: c })).code,
    ).toBe('DEPENDENCY_CYCLE');
    expect(
      (await board.refuse(ticketLink, PERSON, { id: a, kind: 'relates', target: a })).code,
    ).toBe('INVALID_INPUT');
  });
});

describe('ticket.rank', () => {
  it('moves a ticket before, after, to the top and to the bottom', async () => {
    const board = testBoard();
    const [a, b, c] = [await board.create('A'), await board.create('B'), await board.create('C')];
    const order = async () =>
      (await board.run(ticketList, PERSON, { query: 'sort:rank' })).value.tickets.map(
        (ticket) => ticket.id,
      );
    await board.run(ticketRank, PERSON, { id: c, before: a });
    expect(await order()).toEqual([c, a, b]);
    await board.run(ticketRank, PERSON, { id: c, after: b });
    expect(await order()).toEqual([a, b, c]);
    await board.run(ticketRank, PERSON, { id: b, position: 'top' });
    expect(await order()).toEqual([b, a, c]);
    await board.run(ticketRank, PERSON, { id: b, position: 'bottom' });
    expect(await order()).toEqual([a, c, b]);
  });

  it('puts a ticket next to one of another status, in the order every list shares', async () => {
    const board = testBoard();
    const [a, b, c] = [await board.create('A'), await board.create('B'), await board.create('C')];
    await board.run(ticketMove, PERSON, { id: b, to: 'in_progress' });
    const order = async () =>
      (await board.run(ticketList, PERSON, { query: 'sort:rank' })).value.tickets.map(
        (ticket) => ticket.id,
      );
    // C goes between A and B, though B is in another column: a backlog shows all three.
    await board.run(ticketRank, PERSON, { id: c, after: a });
    expect(await order()).toEqual([a, c, b]);
    await board.run(ticketRank, PERSON, { id: a, before: b });
    expect(await order()).toEqual([c, a, b]);
    // Top and bottom are of the ticket's own column: B is alone in it, so nothing moves.
    expect((await board.run(ticketRank, PERSON, { id: b, position: 'top' })).changed).toBe(false);
    await board.run(ticketRank, PERSON, { id: c, position: 'bottom' });
    expect(await order()).toEqual([a, c, b]);
  });

  it('wants exactly one place to go', async () => {
    const board = testBoard();
    const a = await board.create('A');
    const error = await board.refuse(ticketRank, PERSON, { id: a, position: 'top', after: a });
    expect(error.code).toBe('INVALID_INPUT');
  });

  it('does nothing when the ticket is already there', async () => {
    const board = testBoard();
    const a = await board.create('A');
    await board.create('B');
    expect((await board.run(ticketRank, PERSON, { id: a, position: 'top' })).changed).toBe(false);
    expect((await board.run(ticketRank, PERSON, { id: a, before: a })).changed).toBe(false);
  });

  it('respaces the board when two ranks have no room between them', async () => {
    const board = testBoard();
    const a = await board.create('A');
    const b = await board.create('B');
    for (let i = 0; i < 40; i++) {
      await board.run(ticketRank, PERSON, { id: i % 2 === 0 ? b : a, after: i % 2 === 0 ? a : b });
      await board.run(ticketRank, PERSON, { id: i % 2 === 0 ? a : b, position: 'top' });
    }
    const ranks = [(await board.ticket(a)).rank, (await board.ticket(b)).rank];
    expect(Math.max(...ranks.map((rank) => rank.length))).toBeLessThanOrEqual(8);
  });
});

describe('ticket.archive and ticket.restore', () => {
  it('moves the file, keeps the ticket and warns when it was not done', async () => {
    const board = testBoard();
    const id = await board.create('Abandoned');
    const { warnings } = await board.run(ticketArchive, PERSON, { id });
    expect(warnings).toEqual([`${id} was todo, not done.`]);
    const files = Object.keys(board.storage.snapshot());
    expect(files).toContain(`archive/${id}.md`);
    expect(files).not.toContain(`tickets/${id}.md`);
    await board.run(ticketRestore, PERSON, { id });
    expect(Object.keys(board.storage.snapshot())).toContain(`tickets/${id}.md`);
  });

  // Regression (CLA-40): the docs said an archived ticket counts as a finished dependency, and
  // the archive said nothing of the tickets an unfinished one left waiting, out of sight.
  it('leaves what depends on unfinished work waiting, and names it', async () => {
    const board = testBoard();
    const schema = await board.create('Session schema');
    const shipped = await board.create('Shipped', { depends_on: [schema] });
    await board.run(ticketMove, PERSON, { id: shipped, to: 'done' });
    for (let i = 0; i < 6; i++) await board.create(`Spare ${i}`);
    const nine = await board.create('Refresh tokens', { depends_on: [schema] });
    const ten = await board.create('Sign out everywhere', { depends_on: [schema] });
    const gone = await board.create('Old idea', { depends_on: [schema] });
    await board.run(ticketArchive, PERSON, { id: gone });
    expect([nine, ten]).toEqual(['GEN-9', 'GEN-10']);

    const { warnings } = await board.run(ticketArchive, PERSON, { id: schema });
    // Done and archived dependents are not waiting; the rest come in number order, 9 before 10.
    expect(warnings).toEqual([
      `${schema} was todo, not done, so GEN-9 and GEN-10 still wait for it. To go on without it, run \`clara unlink <id> depends_on ${schema}\`.`,
    ]);
    for (const id of [nine, ten]) {
      const { value } = await board.run(ticketGet, PERSON, { id });
      expect(value.waiting_for).toEqual([schema]);
    }
    const ready = (await board.run(ticketNext, AGENT, { limit: 20 })).value.tickets;
    expect(ready.map((ticket) => ticket.id)).not.toContain(nine);

    // With one left waiting, the warning gives the whole command.
    const lone = testBoard();
    const auth = await lone.create('Auth');
    const login = await lone.create('Login', { depends_on: [auth] });
    expect((await lone.run(ticketArchive, PERSON, { id: auth })).warnings).toEqual([
      `${auth} was todo, not done, so ${login} still waits for it. To go on without it, run \`clara unlink ${login} depends_on ${auth}\`.`,
    ]);
  });

  it('lets what depends on a done ticket go on after it is archived', async () => {
    const board = testBoard();
    const auth = await board.create('Auth');
    const login = await board.create('Login', { depends_on: [auth] });
    await board.run(ticketMove, PERSON, { id: auth, to: 'done' });
    expect((await board.run(ticketArchive, PERSON, { id: auth })).warnings).toEqual([]);
    const { value } = await board.run(ticketGet, PERSON, { id: login });
    expect(value.waiting_for).toEqual([]);
    const ready = (await board.run(ticketNext, AGENT, { limit: 5 })).value.tickets;
    expect(ready.map((ticket) => ticket.id)).toContain(login);
  });

  it('is open to agents, and restore wants an archived ticket', async () => {
    const board = testBoard();
    const id = await board.create('Here');
    expect((await board.refuse(ticketRestore, AGENT, { id })).code).toBe('INVALID_INPUT');
    await board.run(ticketArchive, AGENT, { id });
    await board.run(ticketRestore, AGENT, { id });
  });
});

// Regression (M1 review): a ticket whose file could not be read was reported as missing, so
// an agent concluded the work was gone instead of asking for a repair.
describe('a ticket whose file cannot be read', () => {
  it('is reported as unreadable, with what is wrong, not as missing', async () => {
    const board = testBoard();
    const id = await board.create('Send sign-in links by email');
    const path = `tickets/${id}.md`;
    const text = board.storage.snapshot()[path] as string;
    await board.storage.commit(
      [
        {
          type: 'write',
          path,
          content: text
            .replace(/^labels:.*\n/m, '')
            .replace(/^priority: p2$/m, 'priority: p2\nlabels: bug'),
        },
      ],
      'hand edit',
    );
    // Reading it too: `clara show` said "There is no ticket GEN-1. Did you mean GEN-2?".
    await board.create('Rate limits');
    for (const error of [
      await board.refuse(ticketClaim, AGENT, { id }),
      await board.refuse(ticketUpdate, PERSON, { id, priority: 'p1' }),
      await board.refuse(ticketGet, PERSON, { id }),
    ]) {
      expect(error.code).toBe('PARSE_ERROR');
      expect(error.message).toMatch(/^GEN-1 cannot be read\. tickets\/GEN-1\.md: .*labels/);
      expect(error.hint).toContain('`clara doctor` lists every file it cannot read.');
      expect(error.details).toEqual({ ticket: 'GEN-1', path: 'tickets/GEN-1.md' });
    }
  });
});

describe('repositories (D-165)', () => {
  it('keeps each repository once, clears them with an empty list, and refuses what is not one', async () => {
    const board = testBoard();
    const id = await board.create('Expire links', {
      repos: ['acme/api', 'https://github.com/acme/web', 'acme/api'],
    });
    expect((await board.ticket(id)).repos).toEqual(['acme/api', 'https://github.com/acme/web']);
    expect(board.storage.snapshot()[`tickets/${id}.md`]).toContain('repos:');

    await board.run(ticketUpdate, PERSON, { id, repos: [] });
    expect((await board.ticket(id)).repos).toBeUndefined();
    expect(board.storage.snapshot()[`tickets/${id}.md`]).not.toContain('repos:');

    for (const repos of [['http://acme.dev/api'], ['../api'], ['a b'], ['acme/api/extra']]) {
      expect((await board.refuse(ticketUpdate, PERSON, { id, repos })).code).toBe('INVALID_INPUT');
    }
  });
});
