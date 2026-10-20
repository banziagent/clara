import { describe, expect, it } from 'vitest';
import { boardGet, CARD_HANDOFF_LIMIT, cardOut } from '../../../library/ops/board.js';
import { viewSave } from '../../../library/ops/project.js';
import { sprintCreate } from '../../../library/ops/sprints.js';
import { ticketArchive } from '../../../library/ops/tickets.js';
import { ticketCheckpoint, ticketClaim, ticketMove } from '../../../library/ops/workflow.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

describe('board.get', () => {
  it('gives every live ticket as a card, in rank order, without its body', async () => {
    const board = testBoard();
    const first = await board.create('Store sign-in tokens', {
      description: 'A table of tokens.',
      criteria: ['Tokens expire', 'Tokens are single use'],
    });
    const second = await board.create('Send sign-in links', { depends_on: [first] });
    const gone = await board.create('An old idea');
    await board.run(ticketArchive, PERSON, { id: gone });

    const { value, version } = await board.run(boardGet, PERSON);
    expect(value.version).toBe(version);
    expect(value.tickets.map((card) => card.id)).toEqual([first, second]);
    const [tokens, links] = value.tickets;
    expect(tokens).not.toHaveProperty('body');
    expect(tokens?.criteria).toEqual({ done: 0, total: 2 });
    expect(tokens?.waiting_for).toEqual([]);
    expect(links?.waiting_for).toEqual([first]);
    expect(cardOut.array().parse(value.tickets)).toEqual(value.tickets);
  });

  it('counts met criteria and carries the start of the handoff note', async () => {
    const board = testBoard();
    const id = await board.create('Send sign-in links', { criteria: ['Send', 'Expire'] });
    await board.run(ticketClaim, AGENT, { id });
    const note = `Links send. ${'Expiry is next. '.repeat(40)}`;
    await board.run(ticketCheckpoint, AGENT, { id, handoff: note, done: [1] });
    const [card] = (await board.run(boardGet, PERSON)).value.tickets;
    expect(card?.criteria).toEqual({ done: 1, total: 2 });
    expect(card?.handoff?.startsWith('Links send.')).toBe(true);
    expect(card?.handoff?.length).toBeLessThanOrEqual(CARD_HANDOFF_LIMIT);
  });

  it('sees a dependency finish', async () => {
    const board = testBoard();
    const first = await board.create('Store sign-in tokens');
    const second = await board.create('Send sign-in links', { depends_on: [first] });
    await board.run(ticketMove, PERSON, { id: first, to: 'done' });
    const cards = (await board.run(boardGet, PERSON)).value.tickets;
    expect(cards.find((card) => card.id === second)?.waiting_for).toEqual([]);
  });

  it('carries the sprints, views, agents and settings', async () => {
    const board = testBoard();
    await board.run(sprintCreate, PERSON, { name: 'Sign-in', goal: 'People sign in by link' });
    await board.run(viewSave, PERSON, { name: 'mine', query: 'assignee:me' });
    const { value } = await board.run(boardGet, AGENT);
    expect(value.sprints.map((sprint) => sprint.name)).toEqual(['Sign-in']);
    expect(value.views.map((view) => view.name)).toEqual(['mine']);
    expect(value.config.key).toBe((await board.board()).config.key);
    expect(value.problems).toEqual([]);
    expect(Array.isArray(value.agents)).toBe(true);
  });

  it('reports a file that cannot be read, and draws the rest', async () => {
    const board = testBoard();
    await board.create('Send sign-in links');
    await board.storage.commit(
      [{ type: 'write', path: 'tickets/GEN-9.md', content: '---\ntitle: [unclosed\n---\n' }],
      'a broken file',
    );
    const { value } = await board.run(boardGet, PERSON);
    expect(value.tickets).toHaveLength(1);
    expect(value.problems.map((problem) => problem.path)).toEqual(['tickets/GEN-9.md']);
  });
});
