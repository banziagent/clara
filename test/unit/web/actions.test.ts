/** A person's changes to a ticket: shown at once, sent as the operation, with words and undo. */
import { afterEach, describe, expect, it } from 'vitest';
import {
  assigneeChoices,
  assignees,
  moveTicket,
  priorityChoices,
  setPriority,
  statusChoices,
} from '../../../web/state/actions.js';
import { board, card, fakePage, flush } from './fakes.js';

let stop: (() => void) | undefined;
afterEach(() => stop?.());

async function setup(tickets = [card('CLA-1'), card('CLA-2', { type: 'epic' })]) {
  const page = fakePage(board(tickets));
  stop = page.stop;
  await flush();
  return page;
}

describe('moveTicket', () => {
  it('moves at once, holds an unheld ticket for the mover, and offers to undo', async () => {
    const { clara, calls } = await setup();
    const one = clara.store.byId.value.get('CLA-1');
    if (one === undefined) throw new Error('no card');
    const done = moveTicket(clara, one, 'in_progress');
    expect(clara.store.byId.value.get('CLA-1')).toMatchObject({
      status: 'in_progress',
      assignee: 'ada',
    });
    await done;
    expect(calls.at(-1)).toEqual({
      name: 'ticket.move',
      input: { id: 'CLA-1', to: 'in_progress' },
    });
    expect(clara.store.toasts.value.at(-1)).toMatchObject({
      message: 'Moved CLA-1 to In progress.',
      action: { label: 'Undo' },
    });
  });

  it('never holds an epic, nor a ticket moved out of work', async () => {
    const { clara } = await setup();
    const epic = clara.store.byId.value.get('CLA-2');
    const one = clara.store.byId.value.get('CLA-1');
    if (epic === undefined || one === undefined) throw new Error('no card');
    void moveTicket(clara, epic, 'in_progress');
    expect(clara.store.byId.value.get('CLA-2')?.assignee).toBeUndefined();
    void moveTicket(clara, one, 'done');
    expect(clara.store.byId.value.get('CLA-1')?.assignee).toBeUndefined();
  });
});

describe('choices', () => {
  it('offers every status with the current one marked, and moves on choosing another', async () => {
    const { clara, calls } = await setup();
    const one = clara.store.byId.value.get('CLA-1');
    if (one === undefined) throw new Error('no card');
    const choices = statusChoices(clara, one);
    expect(choices.map((c) => c.label)).toEqual([
      'Backlog',
      'Todo',
      'In progress',
      'Blocked',
      'In review',
      'Done',
    ]);
    expect(choices.filter((c) => c.current).map((c) => c.label)).toEqual(['Todo']);
    choices[1]?.run();
    expect(calls.filter((c) => c.name === 'ticket.move')).toHaveLength(0);
    choices[5]?.run();
    expect(calls.filter((c) => c.name === 'ticket.move')).toHaveLength(1);
  });

  it('offers nobody, the people and the agents, and assigns or unassigns', async () => {
    const { clara, calls } = await setup([card('CLA-1', { assignee: 'bharat' })]);
    expect(assignees(clara)).toEqual(['ada', 'bharat', 'agent:claude']);
    const one = clara.store.byId.value.get('CLA-1');
    if (one === undefined) throw new Error('no card');
    const choices = assigneeChoices(clara, one);
    expect(choices.map((c) => [c.label, c.group, c.hint, c.current])).toEqual([
      ['Nobody', undefined, undefined, false],
      ['ada', 'People', 'you', false],
      ['bharat', 'People', undefined, true],
      ['claude', 'Agents', undefined, false],
    ]);
    choices[3]?.run();
    expect(clara.store.byId.value.get('CLA-1')?.assignee).toBe('agent:claude');
    expect(calls.at(-1)).toEqual({
      name: 'ticket.assign',
      input: { id: 'CLA-1', assignee: 'agent:claude' },
    });
    choices[0]?.run();
    expect(calls.at(-1)).toEqual({ name: 'ticket.assign', input: { id: 'CLA-1', assignee: null } });
    expect(clara.store.byId.value.get('CLA-1')?.assignee).toBeUndefined();
  });

  it('sets a priority with words a person reads', async () => {
    const { clara, calls } = await setup();
    const one = clara.store.byId.value.get('CLA-1');
    if (one === undefined) throw new Error('no card');
    expect(priorityChoices(clara, one).map((c) => c.label)).toEqual([
      'Urgent (P0)',
      'High (P1)',
      'Medium (P2)',
      'Low (P3)',
    ]);
    await setPriority(clara, one, 'p0');
    expect(calls.at(-1)).toEqual({ name: 'ticket.update', input: { id: 'CLA-1', priority: 'p0' } });
    expect(clara.store.toasts.value.at(-1)?.message).toBe('Set CLA-1 to Urgent (P0).');
  });
});
