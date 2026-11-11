/**
 * Which playbooks and decisions reach a ticket's context pack (D10, D-119): paths a note is
 * about, and relevance from links, the epic, labels and the files work touched. No model call,
 * so the same board always gives the same notes in the same order.
 */
import { describe, expect, it } from 'vitest';
import { pathMatches, relevantNotes } from '../../../library/context/notes.js';
import type { Note } from '../../../library/model/types.js';
import { makeTicket } from '../../helpers/factory.js';

function note(name: string, overrides: Partial<Note> = {}): Note {
  return {
    kind: 'playbook',
    name,
    title: name,
    status: 'accepted',
    labels: [],
    tickets: [],
    files: [],
    body: `How to ${name}.`,
    ...overrides,
  };
}

describe('pathMatches', () => {
  it.each([
    ['src/email.ts', 'src/email.ts', true],
    ['src/email.ts', 'src/email.tsx', false],
    ['src/email', 'src/email/send.ts', true],
    ['src/email', 'src/emails/send.ts', false],
    ['src/email/', 'src/email/send.ts', true],
    ['src/email/', 'src/email', false],
    ['src/*.ts', 'src/email.ts', true],
    ['src/*.ts', 'src/email/send.ts', false],
    ['src/**/*.test.ts', 'src/email.test.ts', true],
    ['src/**/*.test.ts', 'src/email/deep/send.test.ts', true],
    ['src/**/*.test.ts', 'test/email.test.ts', false],
    ['migrations/**', 'migrations/0007_tokens.sql', true],
    ['**/package.json', 'package.json', true],
    ['**/package.json', 'web/package.json', true],
    // What a regular expression would read as special is only itself in a path.
    ['docs/(draft)+.md', 'docs/(draft)+.md', true],
    ['docs/(draft)+.md', 'docs/draftdraft.md', false],
    ['src/a.ts', 'src/abts', false],
  ])('%s against %s is %s', (pattern, path, expected) => {
    expect(pathMatches(pattern, path)).toBe(expected);
  });
});

describe('relevantNotes', () => {
  const ticket = makeTicket({
    id: 'GEN-12',
    title: 'Add email sign-in',
    labels: ['auth', 'email'],
    epic: 'GEN-1',
    depends_on: ['GEN-4'],
  });
  const subject = { ticket, dependencies: ['GEN-4'], files: ['src/auth/tokens.ts'] };

  it('scores a note by what ties it to the ticket, and says why', () => {
    const found = relevantNotes(
      [
        note('send-links', { tickets: ['GEN-12'] }),
        note('sign-in-epic', { tickets: ['GEN-1'] }),
        note('token-store', { tickets: ['GEN-4'] }),
        note('auth-rules', { labels: ['Auth'] }),
        note('token-paths', { files: ['src/auth/'] }),
      ],
      subject,
    );
    expect(found.map(({ note: { name }, why, score }) => ({ name, why, score }))).toEqual([
      { name: 'send-links', why: ['names GEN-12'], score: 8 },
      { name: 'sign-in-epic', why: ['names GEN-1'], score: 5 },
      { name: 'token-store', why: ['names GEN-4'], score: 3 },
      { name: 'auth-rules', why: ['label Auth'], score: 2 },
      { name: 'token-paths', why: ['src/auth/'], score: 2 },
    ]);
  });

  it('adds up every tie, counting at most three labels and one path', () => {
    const [found] = relevantNotes(
      [
        note('everything', {
          tickets: ['GEN-12', 'GEN-4'],
          labels: ['auth', 'email', 'auth-2', 'email-2'],
          files: ['src/auth/', 'src/auth/tokens.ts'],
        }),
      ],
      {
        ...subject,
        ticket: { ...ticket, labels: ['auth', 'email', 'auth-2', 'email-2'] },
      },
    );
    expect(found?.why).toEqual([
      'names GEN-12',
      'names GEN-4',
      'label auth',
      'label email',
      'label auth-2',
      'src/auth/',
    ]);
    expect(found?.score).toBe(8 + 3 + 2 * 3 + 2);
  });

  it('leaves out drafts and notes that bear on nothing here', () => {
    expect(
      relevantNotes(
        [
          note('draft', { status: 'draft', tickets: ['GEN-12'] }),
          note('billing', { labels: ['billing'], files: ['src/billing/'], tickets: ['GEN-30'] }),
        ],
        subject,
      ),
    ).toEqual([]);
  });

  it('puts a decision before a playbook on a tie, then the newest accepted, then by name', () => {
    const found = relevantNotes(
      [
        note('b-old', { labels: ['auth'], accepted: '2026-11-01T10:00:00Z' }),
        note('a-old', { labels: ['auth'], accepted: '2026-11-01T10:00:00Z' }),
        note('new', { labels: ['auth'], accepted: '2026-11-18T10:00:00Z' }),
        note('chosen', { kind: 'decision', labels: ['auth'] }),
      ],
      subject,
    );
    expect(found.map((each) => each.note.name)).toEqual(['chosen', 'new', 'a-old', 'b-old']);
  });

  it('counts the parent as it counts the epic', () => {
    const { epic: _epic, ...unplaced } = ticket;
    const child = { ...subject, ticket: { ...unplaced, parent: 'GEN-9' } };
    const [found] = relevantNotes([note('parent', { tickets: ['GEN-9'] })], child);
    expect(found).toMatchObject({ why: ['names GEN-9'], score: 5 });
  });
});
