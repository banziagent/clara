import { describe, expect, it } from 'vitest';
import { readImport } from '../../../library/import/index.js';
import { readFixture, refusal } from './read.js';

describe('Trello import', () => {
  const read = readFixture('trello');

  it('maps a card’s list to its status', () => {
    expect(read.items.map((item) => [item.original_id, item.status])).toEqual([
      ['card-1', 'in_progress'],
      ['card-2', 'in_review'],
      ['card-3', 'done'],
      ['card-7', 'backlog'],
      ['card-8', 'todo'],
    ]);
  });

  it('reads labels, members, checklists in order and the due date', () => {
    expect(read.items[0]).toEqual({
      original_id: 'card-1',
      title: 'New home page',
      type: 'story',
      status: 'in_progress',
      priority: 'p1',
      assignee: 'sherwin',
      labels: ['Feature', 'Priority: High', 'Q-A / copy'],
      description: 'A home page that says what the product does.',
      criteria: ['Shows the logo', 'Links to the docs', 'Works on phones'],
      depends_on: [],
      due: '2026-12-04',
    });
    expect(read.items[1]).toMatchObject({ type: 'bug', priority: 'p2' });
    expect(read.items[1]?.assignee).toBeUndefined();
  });

  it('warns for a label it rewrites and a second member', () => {
    expect(read.warnings).toEqual([
      'card-1: the label "Q&A / copy" was written as "Q-A / copy".',
      'card-1: a ticket has one assignee, so sherwin was kept and bharat_k left out.',
    ]);
  });

  it('skips archived cards, cards in archived lists and cards without an id', () => {
    expect(read.skipped).toEqual([
      { original_id: 'card-4', reason: 'It is archived in Trello.' },
      { original_id: 'card-5', reason: 'Its list "Old ideas" is archived in Trello.' },
      { reason: 'Card 6 has no id.' },
    ]);
  });

  it('reads a board with nothing but cards', () => {
    const read = readImport('trello', {
      'board.json': JSON.stringify({ cards: [{ id: 'c', name: 'Card', idLabels: 'x' }, 7] }),
    });
    expect(read.items).toEqual([
      expect.objectContaining({ original_id: 'c', status: 'todo', labels: [], criteria: [] }),
    ]);
    expect(read.skipped).toEqual([{ reason: 'Card 2 has no id.' }]);
  });

  it('refuses JSON that is not a board export', () => {
    const error = refusal('trello', { 'board.json': '[]' });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toBe('The Trello file is not a board export: it has no "cards".');
    expect(error.hint).toContain('Export as JSON');
    expect(refusal('trello', { 'board.json': '{' }).message).toMatch(
      /^The Trello file is not JSON/,
    );
  });
});
