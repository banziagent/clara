/**
 * A hand-in leaves the chat's story in the brain (D-171): one note per ticket in
 * `conversations/`, a round per hand-in, a line in `log.md`, and nothing when the board says not to.
 */
import { describe, expect, it } from 'vitest';
import {
  actorLink,
  conversationOf,
  conversationPath,
} from '../../../library/brain/conversation.js';
import { serializeConfig } from '../../../library/format/config.js';
import { ticketContext } from '../../../library/ops/context.js';
import {
  ticketAnswer,
  ticketBlock,
  ticketClaim,
  ticketComplete,
  ticketRequestChanges,
} from '../../../library/ops/workflow.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';
import { makeConfig } from '../../helpers/factory.js';

function notes(board: ReturnType<typeof testBoard>, folder: string) {
  return Object.keys(board.storage.snapshot()).filter((path) => path.startsWith(`${folder}/`));
}

describe('conversation notes', () => {
  it('names the note by day, ticket and title, and finds it again by the ticket', () => {
    expect(conversationPath('2026-11-27', 'GEN-12', 'Add email sign-in!')).toBe(
      'conversations/2026-11-27-GEN-12-add-email-sign-in.md',
    );
    const paths = [
      'conversations/2026-11-27-GEN-120-other.md',
      'conversations/2026-11-27-GEN-12-add-email-sign-in.md',
    ];
    expect(conversationOf(paths, 'GEN-12')).toBe(paths[1]);
    expect(conversationOf(paths, 'GEN-1')).toBeUndefined();
    expect(actorLink('agent:claude')).toBe('[[agents/claude|claude]]');
    expect(actorLink('ada')).toBe('[[people/ada|ada]]');
  });

  it('writes one on the first hand-in, with the summary, the answers and links', async () => {
    const board = testBoard();
    const epic = await board.create('Passwordless sign-in', { type: 'epic' });
    const id = await board.create('Add email sign-in', {
      epic,
      criteria: ['Links expire after 15 minutes'],
    });
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketBlock, AGENT, {
      id,
      reason: 'The region is not decided',
      question: 'Which region sends the mail?',
    });
    await board.run(ticketAnswer, PERSON, { id, answer: 'The EU one.' });
    await board.run(ticketComplete, AGENT, { id, summary: 'Links are sent and expire.' });

    const [path] = notes(board, 'conversations');
    expect(path).toMatch(
      new RegExp(`^conversations/\\d{4}-\\d{2}-\\d{2}-${id}-add-email-sign-in\\.md$`),
    );
    const text = board.storage.snapshot()[path as string] as string;
    expect(text).toContain(`ticket: ${id}`);
    expect(text).toContain('type: conversation');
    expect(text).toContain(`[[${id}]]`);
    expect(text).toContain(`[[${epic}]]`);
    expect(text).toContain('[[agents/claude|claude]]');
    expect(text).toContain('## Round 1');
    expect(text).toContain('Links are sent and expire.');
    expect(text).toContain('Asked: Which region sends the mail?');
    expect(text).toContain(`[[people/${PERSON}|${PERSON}]] answered: The EU one.`);
    expect(text).toContain('- [ ] Links expire after 15 minutes');
    expect(board.storage.snapshot()['log.md']).toMatch(
      new RegExp(`## \\[\\d{4}-\\d{2}-\\d{2}\\] conversation \\| ${id} Add email sign-in`),
    );
  });

  it('adds a round when the work comes back from review, with what the review asked for', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketComplete, AGENT, { id, summary: 'First go.' });
    await board.run(ticketRequestChanges, PERSON, { id, note: 'Links must be single use.' });
    await board.run(ticketComplete, AGENT, { id, summary: 'Links are single use now.' });

    const paths = notes(board, 'conversations');
    expect(paths).toHaveLength(1);
    const text = board.storage.snapshot()[paths[0] as string] as string;
    expect(text.indexOf('## Round 1')).toBeLessThan(text.indexOf('## Round 2'));
    const second = text.slice(text.indexOf('## Round 2'));
    expect(second).toContain('Links are single use now.');
    expect(second).toContain(`[[people/${PERSON}|${PERSON}]]: Links must be single use.`);
    expect(text.slice(0, text.indexOf('## Round 2'))).not.toContain('single use');
  });

  it('writes nothing when the board says brain.remember is false', async () => {
    const config = makeConfig();
    const board = testBoard(
      {},
      { files: { 'config.json': serializeConfig({ ...config, brain: { remember: false } }) } },
    );
    const id = await board.create('Add email sign-in');
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketComplete, AGENT, { id, summary: 'Done.' });
    expect(notes(board, 'conversations')).toEqual([]);
  });

  it('gives the next ticket the note of the work it builds on', async () => {
    const board = testBoard();
    const first = await board.create('Add the sessions table');
    await board.run(ticketClaim, AGENT, { id: first });
    await board.run(ticketComplete, AGENT, { id: first, summary: 'Sessions live in Postgres.' });
    const next = await board.create('Sign people out everywhere', { depends_on: [first] });
    const pack = (await board.run(ticketContext, AGENT, { id: next })).value;
    const [note] = pack.brain;
    expect(note?.path).toMatch(/^conversations\//);
    expect(note?.why).toEqual([`links to ${first}`]);
    expect(note?.text).toContain('Sessions live in Postgres.');
  });
});
