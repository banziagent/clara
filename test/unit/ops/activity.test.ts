import { describe, expect, it } from 'vitest';
import { effectiveEvents } from '../../../library/log/log.js';
import { replay } from '../../../library/log/replay.js';
import { activityInbox, activityList, activityUndo } from '../../../library/ops/activity.js';
import { execute } from '../../../library/ops/engine.js';
import { configSet } from '../../../library/ops/project.js';
import { ticketArchive, ticketUpdate } from '../../../library/ops/tickets.js';
import { UNDO_PREFIX } from '../../../library/ops/undo-store.js';
import {
  ticketAnswer,
  ticketBlock,
  ticketClaim,
  ticketComment,
  ticketComplete,
  ticketMove,
} from '../../../library/ops/workflow.js';
import { AGENT, OTHER_AGENT, OTHER_PERSON, PERSON, testBoard } from '../../helpers/board.js';

describe('activity.list', () => {
  it('shows events newest first, for the board or one ticket, by anyone or one actor', async () => {
    const board = testBoard();
    const a = await board.create('A');
    const b = await board.create('B');
    await board.run(ticketClaim, AGENT, { id: a });
    await board.run(ticketComment, OTHER_PERSON, { id: b, text: 'Looks good.' });

    const all = await board.run(activityList, PERSON, {});
    expect(all.value.events.map((event) => event.kind)).toEqual([
      'commented',
      'claimed',
      'created',
      'created',
    ]);
    const one = await board.run(activityList, PERSON, { ticket: a.toLowerCase() });
    expect(one.value.events.map((event) => event.kind)).toEqual(['claimed', 'created']);
    const theirs = await board.run(activityList, PERSON, { actor: AGENT });
    expect(theirs.value.events.map((event) => event.ticket)).toEqual([a]);
  });

  it('says when there is more than the limit', async () => {
    const board = testBoard();
    for (const title of ['A', 'B', 'C']) await board.create(title);
    const { value } = await board.run(activityList, PERSON, { limit: 2 });
    expect(value.events).toHaveLength(2);
    expect(value.more).toBe(true);
  });
});

describe('activity.undo', () => {
  it('puts the files back, logs the undo, and hides the undone events', async () => {
    const board = testBoard();
    const id = await board.create('Email sign-in');
    const before = board.storage.snapshot()[`tickets/${id}.md`];
    await board.run(ticketUpdate, PERSON, { id, title: 'Magic links', points: 3 });

    const { value } = await board.run(activityUndo, PERSON, {});
    expect(value).toEqual({ op: 'ticket.update', events: 1, tickets: [id] });
    expect(board.storage.snapshot()[`tickets/${id}.md`]).toBe(before);
    expect(board.storage.messages.at(-1)).toBe('clara: undone (sherwin)');

    const listed = await board.run(activityList, PERSON, {});
    expect(listed.value.events.map((event) => event.kind)).toEqual(['undone', 'created']);
    expect(await board.local.keys(UNDO_PREFIX)).toHaveLength(1);
  });

  it('goes back one change at a time, and then has nothing left', async () => {
    const board = testBoard();
    await board.create('One');
    await board.create('Two');
    await board.run(activityUndo, PERSON, {});
    await board.run(activityUndo, PERSON, {});
    expect((await board.board()).tickets.size).toBe(0);
    const error = await board.refuse(activityUndo, PERSON, {});
    expect(error.code).toBe('UNDO_EMPTY');
    expect(error.message).toBe('There is nothing for sherwin to undo.');
  });

  it('never gives an undone ticket id to a new ticket', async () => {
    const board = testBoard();
    await board.create('One');
    await board.create('Two');
    await board.run(activityUndo, PERSON, {});
    expect(await board.create('Three')).toBe('GEN-3');
  });

  it('undoes only your own changes', async () => {
    const board = testBoard();
    await board.create('Mine');
    const error = await board.refuse(activityUndo, OTHER_PERSON, {});
    expect(error.code).toBe('UNDO_EMPTY');
  });

  it('refuses when someone changed the files since, and keeps the record', async () => {
    const board = testBoard();
    const id = await board.create('Email sign-in');
    await board.run(ticketClaim, AGENT, { id });
    const error = await board.refuse(activityUndo, PERSON, {});
    expect(error.code).toBe('UNDO_CHANGED');
    expect(error.details).toEqual({ path: `tickets/${id}.md`, op: 'ticket.create' });
    expect(await board.local.keys(UNDO_PREFIX)).toHaveLength(1);
  });

  it('undoes an archive, and the log replays to the files', async () => {
    const board = testBoard();
    const id = await board.create('Old work');
    await board.run(ticketClaim, PERSON, { id });
    await board.run(ticketArchive, PERSON, { id });
    await board.run(activityUndo, PERSON, {});
    const ticket = await board.ticket(id);
    expect((await board.board()).tickets.has(id)).toBe(true);
    const replayed = replay(await board.events()).get(id);
    expect(replayed).toMatchObject({ status: ticket.status, assignee: PERSON, archived: false });
  });

  it('moves an epic to done when an undo finishes its last ticket', async () => {
    // Regression: undo put the files back behind the transaction's back, so the epic stayed
    // in todo with every ticket in it done. Found by the property that doctor finds nothing.
    const board = testBoard();
    const epic = await board.create('Sign-in', { type: 'epic' });
    const links = await board.create('Email links', { epic });
    const sessions = await board.create('Sessions', { epic });
    await board.run(ticketMove, PERSON, { id: sessions, to: 'done' });
    await board.run(ticketMove, PERSON, { id: sessions, to: 'backlog' });
    await board.run(ticketMove, OTHER_PERSON, { id: links, to: 'done' });
    expect((await board.ticket(epic)).status).toBe('todo');

    await board.run(activityUndo, PERSON, {});
    expect((await board.ticket(sessions)).status).toBe('done');
    expect((await board.ticket(epic)).status).toBe('done');
    expect((await board.events()).at(-1)).toMatchObject({
      kind: 'moved',
      ticket: epic,
      actor: 'system',
      data: { from: 'todo', to: 'done', via: 'epic' },
    });
    expect(replay(effectiveEvents(await board.events())).get(epic)?.status).toBe('done');
  });

  it('is not available without a machine-local store', async () => {
    const board = testBoard();
    await board.create('Somewhere else');
    const error = await execute(
      activityUndo,
      { ...board.session, local: undefined },
      PERSON,
      {},
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'UNDO_EMPTY', message: 'Undo is not available here.' });
  });

  it('takes back the change it names, not a later one', async () => {
    // Regression: the page's undo button sent a bare undo, which took back the person's
    // newest change: a comment made after a move was undone, and the move stayed.
    const board = testBoard();
    const moved = await board.create('Move me');
    const other = await board.create('Comment on me');
    const move = await board.run(ticketMove, PERSON, { id: moved, to: 'in_progress' });
    await board.run(ticketComment, PERSON, { id: other, text: 'Still wanted.' });

    const change = move.events[0]?.id as string;
    const { value } = await board.run(activityUndo, PERSON, { change });
    expect(value).toEqual({ op: 'ticket.move', events: 1, tickets: [moved] });
    expect((await board.ticket(moved)).status).toBe('todo');
    const kept = effectiveEvents(await board.events()).filter((e) => e.ticket === other);
    expect(kept.map((event) => event.kind)).toEqual(['created', 'commented']);
    const undone = (await board.events()).at(-1);
    expect(undone).toMatchObject({ kind: 'undone', data: { events: [change], op: 'ticket.move' } });
  });

  it('refuses a named change that is not yours, or was undone already', async () => {
    const board = testBoard();
    const id = await board.create('Mine');
    const made = await board.run(ticketUpdate, PERSON, { id, title: 'Still mine' });
    const change = made.events[0]?.id as string;

    const theirs = await board.refuse(activityUndo, OTHER_PERSON, { change });
    expect(theirs.code).toBe('UNDO_EMPTY');
    expect(theirs.message).toBe(
      'That change cannot be undone: it was undone already, or it is not yours.',
    );
    await board.run(activityUndo, PERSON, { change });
    expect((await board.refuse(activityUndo, PERSON, { change })).code).toBe('UNDO_EMPTY');
    expect((await board.ticket(id)).title).toBe('Mine');
  });

  it('refuses a named change whose files changed since', async () => {
    const board = testBoard();
    const id = await board.create('Email sign-in');
    const first = await board.run(ticketUpdate, PERSON, { id, title: 'Magic links' });
    await board.run(ticketUpdate, PERSON, { id, points: 3 });
    const error = await board.refuse(activityUndo, PERSON, {
      change: first.events[0]?.id as string,
    });
    expect(error.code).toBe('UNDO_CHANGED');
    expect((await board.ticket(id)).points).toBe(3);
  });

  it('takes only an event id as the change', async () => {
    const board = testBoard();
    await board.create('One');
    const error = await board.refuse(activityUndo, PERSON, { change: '../../secrets' });
    expect(error.code).toBe('INVALID_INPUT');
  });

  it('cannot be undone itself', async () => {
    const board = testBoard();
    await board.create('One');
    await board.run(activityUndo, PERSON, {});
    expect(await board.local.keys(UNDO_PREFIX)).toEqual([]);
    expect(effectiveEvents(await board.events()).map((event) => event.kind)).toEqual(['undone']);
  });
});

describe('activity.inbox', () => {
  it('shows a person blocked work, work to review and open mentions', async () => {
    const board = testBoard();
    const blocked = await board.create('Blocked');
    await board.run(ticketClaim, AGENT, { id: blocked });
    await board.run(ticketBlock, AGENT, { id: blocked, reason: 'r', question: 'Which one?' });
    const review = await board.create('Review me');
    await board.run(ticketClaim, AGENT, { id: review });
    await board.run(ticketComplete, AGENT, { id: review, summary: 'Done.' });
    const mentioned = await board.create('Mentioned');
    await board.run(ticketComment, AGENT, { id: mentioned, text: '@sherwin which colour?' });

    const { value } = await board.run(activityInbox, PERSON, {});
    expect(value.blocked.map((ticket) => ticket.id)).toEqual([blocked]);
    expect(value.review.map((ticket) => ticket.id)).toEqual([review]);
    expect(value.mentions.map((mention) => mention.ticket.id)).toEqual([mentioned]);

    await board.run(ticketComment, PERSON, { id: mentioned, text: 'Blue.' });
    await board.run(ticketAnswer, PERSON, { id: blocked, answer: 'The first.' });
    const after = await board.run(activityInbox, PERSON, {});
    expect(after.value.mentions).toEqual([]);
    expect(after.value.blocked).toEqual([]);
  });

  it('shows an agent its own blocked work, and review only as the reviewer in agent mode', async () => {
    const board = testBoard();
    const id = await board.create('Review me');
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketComplete, AGENT, { id, summary: 'Done.' });
    expect((await board.run(activityInbox, OTHER_AGENT, {})).value.review).toEqual([]);

    await board.run(configSet, PERSON, { key: 'review.mode', value: 'agent' });
    expect((await board.run(activityInbox, OTHER_AGENT, {})).value.review).toHaveLength(1);
    expect((await board.run(activityInbox, AGENT, {})).value.review).toEqual([]);

    await board.run(configSet, PERSON, { key: 'review.reviewer', value: 'gemini' });
    expect((await board.run(activityInbox, OTHER_AGENT, {})).value.review).toEqual([]);
    expect((await board.run(activityInbox, PERSON, {})).value.review).toEqual([]);
  });
});
