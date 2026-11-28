import { describe, expect, it } from 'vitest';
import { serializeConfig } from '../../../library/format/config.js';
import type { RepoReader } from '../../../library/model/changes.js';
import { brainWrite } from '../../../library/ops/brain.js';
import {
  cutText,
  ideaGet,
  ideaUpdate,
  ticketContext,
  ticketReview,
} from '../../../library/ops/context.js';
import { knowledgeAccept, knowledgePropose } from '../../../library/ops/knowledge.js';
import { configSet, projectStandup } from '../../../library/ops/project.js';
import { ticketLink, ticketList } from '../../../library/ops/tickets.js';
import {
  ticketAnswer,
  ticketApprove,
  ticketBlock,
  ticketCheckpoint,
  ticketClaim,
  ticketComment,
  ticketComplete,
  ticketRequestChanges,
  verifyRecord,
} from '../../../library/ops/workflow.js';
import {
  AGENT,
  OTHER_AGENT,
  OTHER_PERSON,
  PERSON,
  type TestBoard,
  testBoard,
} from '../../helpers/board.js';
import { makeConfig } from '../../helpers/factory.js';
import { fc } from '../../helpers/property.js';

const COMMIT = '3f9c2a17be04d1c58e6a0f2b9d4e7c1a5b8f6e20';
const CHECKS = [{ name: 'test', run: 'npm test', timeout_s: 600 }];

const IDEA = `# Genesis

A sign-in service for small teams: email links instead of passwords.

## Out of scope

Single sign-on.
`;

function boardWithIdea(idea = IDEA): TestBoard {
  return testBoard(
    {},
    {
      files: {
        'config.json': serializeConfig(makeConfig({ checks: CHECKS })),
        'idea.md': idea,
      },
    },
  );
}

async function context(board: TestBoard, id: string, budget?: number) {
  const input = budget === undefined ? { id } : { id, budget };
  return (await board.run(ticketContext, AGENT, input)).value;
}

/** A dependency that an agent built and handed in, and a person approved. */
async function delivered(board: TestBoard, title: string, summary: string) {
  const id = await board.create(title);
  await board.run(ticketClaim, OTHER_AGENT, { id });
  await board.run(ticketComplete, OTHER_AGENT, { id, summary, commit: COMMIT, pr: '41' });
  await board.run(ticketApprove, PERSON, { id });
  return id;
}

describe('idea.get', () => {
  it('says when nobody has written the idea yet', async () => {
    const board = testBoard();
    expect((await board.run(ideaGet, AGENT)).value).toEqual({ text: '', exists: false });
  });

  it('returns the idea as written', async () => {
    const board = boardWithIdea();
    expect((await board.run(ideaGet, AGENT)).value).toEqual({ text: IDEA, exists: true });
  });
});

describe('idea.update', () => {
  it('writes the idea, ending it with a new line, and logs it once', async () => {
    const board = testBoard();
    const saved = await board.run(ideaUpdate, PERSON, { text: '# Genesis\n\nSign-in links.' });
    expect(saved.value).toEqual({
      text: '# Genesis\n\nSign-in links.\n',
      exists: true,
      changed: true,
    });
    expect((await board.storage.read('idea.md'))?.content).toBe('# Genesis\n\nSign-in links.\n');
    const events = (await board.events()).filter((event) => event.kind === 'doc_saved');
    expect(events).toEqual([expect.objectContaining({ actor: PERSON, data: { path: 'idea.md' } })]);
  });

  it('changes nothing when the text is the same', async () => {
    const board = boardWithIdea();
    const before = await board.storage.version();
    const same = await board.run(ideaUpdate, PERSON, { text: IDEA, base: IDEA });
    expect(same.value.changed).toBe(false);
    expect(await board.storage.version()).toBe(before);
  });

  it('refuses to save over a change made since the edit began', async () => {
    const board = boardWithIdea();
    await board.run(ideaUpdate, OTHER_PERSON, { text: `${IDEA}\nA new line.\n`, base: IDEA });
    const error = await board.refuse(ideaUpdate, PERSON, { text: 'Mine.', base: IDEA });
    expect(error.code).toBe('STALE_EDIT');
    expect((await board.storage.read('idea.md'))?.content).toContain('A new line.');
  });

  it('is written by an agent from what the person told it (D-157)', async () => {
    const board = boardWithIdea();
    await board.run(ideaUpdate, AGENT, { text: 'A sign-in page for the clinic.' });
  });
});

describe('ticket.context', () => {
  it('gathers the ticket, its criteria, its handoff, its epic and the opening of the idea', async () => {
    const board = boardWithIdea();
    const epic = await board.create('Passwordless sign-in', {
      type: 'epic',
      description: 'Everything a person needs to sign in with an emailed link.',
    });
    const id = await board.create('Add email sign-in', {
      epic,
      description: 'Send a link that signs the person in.',
      criteria: ['Links expire after 15 minutes', 'A used link cannot be used again'],
    });
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketCheckpoint, AGENT, {
      id,
      handoff: 'Links send. Expiry is next.',
      done: [1],
    });

    const pack = await context(board, id);
    expect(pack.ticket).toMatchObject({ id, title: 'Add email sign-in', status: 'in_progress' });
    expect(pack.ticket).not.toHaveProperty('body');
    expect(pack.description).toBe('Send a link that signs the person in.');
    expect(pack.criteria).toEqual([
      { text: 'Links expire after 15 minutes', done: true },
      { text: 'A used link cannot be used again', done: false },
    ]);
    expect(pack.handoff).toBe('Links send. Expiry is next.');
    expect(pack.epic).toEqual({
      id: epic,
      title: 'Passwordless sign-in',
      type: 'epic',
      status: 'todo',
      description: 'Everything a person needs to sign in with an emailed link.',
    });
    // The opening only: what comes after the first second-level heading is left for later.
    expect(pack.idea).toBe(
      '# Genesis\n\nA sign-in service for small teams: email links instead of passwords.',
    );
    expect(pack.checks).toEqual([{ name: 'test', run: 'npm test' }]);
    expect(pack.omitted).toEqual([]);
    expect(pack.size).toBeLessThanOrEqual(pack.budget);
    expect(pack.budget).toBe(16_000);
  });

  it('says what each finished dependency delivered, and what the ticket still waits for', async () => {
    const board = testBoard();
    const store = await delivered(
      board,
      'Store sign-in tokens',
      'Tokens live in the sessions table.',
    );
    const mail = await board.create('Send mail through the provider');
    const id = await board.create('Add email sign-in', { depends_on: [store, mail] });

    const pack = await context(board, id);
    expect(pack.dependencies).toEqual([
      {
        id: store,
        title: 'Store sign-in tokens',
        type: 'task',
        status: 'done',
        summary: 'Tokens live in the sessions table.',
        commit: COMMIT,
        pr: '41',
      },
      { id: mail, title: 'Send mail through the provider', type: 'task', status: 'todo' },
    ]);
    expect(pack.waiting_for).toEqual([mail]);
  });

  it('keeps only the review notes given since the work was last handed in', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketComplete, AGENT, { id, summary: 'Links send.' });
    await board.run(ticketRequestChanges, PERSON, { id, note: 'Expire the links.' });
    expect((await context(board, id)).review_notes).toMatchObject([
      { actor: PERSON, text: 'Expire the links.' },
    ]);

    await board.run(ticketComplete, AGENT, { id, summary: 'Links expire after 15 minutes.' });
    expect((await context(board, id)).review_notes).toEqual([]);
  });

  it('carries the questions people answered', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketBlock, AGENT, {
      id,
      reason: 'The expiry is not decided',
      question: 'How long should a link last?',
    });
    await board.run(ticketAnswer, PERSON, { id, answer: 'Fifteen minutes.' });

    expect((await context(board, id)).answers).toMatchObject([
      { actor: PERSON, question: 'How long should a link last?', answer: 'Fifteen minutes.' },
    ]);
  });

  it('keeps the newest twenty comments, in order, and counts the rest', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    for (let n = 1; n <= 23; n++) await board.run(ticketComment, PERSON, { id, text: `Note ${n}` });

    const pack = await context(board, id);
    expect(pack.comments.map((comment) => comment.text)).toEqual(
      Array.from({ length: 20 }, (_, index) => `Note ${index + 4}`),
    );
    expect(pack.omitted).toEqual(['3 older comments']);
  });

  it('lists related and duplicate tickets with the kind of link', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    const near = await board.create('Add magic links to the mobile app');
    const same = await board.create('Passwordless email sign-in');
    await board.run(ticketLink, PERSON, { id, kind: 'relates', target: near });
    await board.run(ticketLink, PERSON, { id, kind: 'duplicates', target: same });

    expect((await context(board, id)).related).toEqual([
      {
        id: near,
        title: 'Add magic links to the mobile app',
        type: 'task',
        status: 'todo',
        link: 'relates',
      },
      {
        id: same,
        title: 'Passwordless email sign-in',
        type: 'task',
        status: 'todo',
        link: 'duplicates',
      },
    ]);
  });

  it('stays within its budget, keeps every criterion, and says what it cut', async () => {
    const board = boardWithIdea();
    const paragraph = 'The link carries a single-use token that the server checks once. ';
    const id = await board.create('Add email sign-in', {
      description: paragraph.repeat(80).trim(),
      criteria: ['Links expire after 15 minutes', 'A used link cannot be used again'],
    });
    for (let n = 1; n <= 5; n++) {
      await board.run(ticketComment, PERSON, { id, text: paragraph.repeat(4).trim() });
    }

    const pack = await context(board, id, 2_000);
    expect(pack.size).toBeLessThanOrEqual(2_000);
    expect(pack.criteria).toHaveLength(2);
    // The description may take half the budget and is cut at a word, with a mark.
    expect(pack.description.length).toBeLessThanOrEqual(1_000);
    expect(pack.description.endsWith('\n[…]')).toBe(true);
    expect(pack.omitted).toContain("the rest of the ticket's description");
    expect(pack.omitted.some((what) => what.endsWith('older comments'))).toBe(true);
  });

  it('never goes over its budget, whatever the board holds', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 0, maxLength: 6_000 }),
        fc.array(fc.string({ minLength: 1, maxLength: 900 }), { maxLength: 8 }),
        fc.integer({ min: 2_000, max: 6_000 }),
        async (description, comments, budget) => {
          const board = testBoard();
          const id = await board.create('Add email sign-in', {
            description: description.trim() === '' ? 'Send a link.' : description,
          });
          for (const text of comments) {
            if (text.trim() !== '') await board.run(ticketComment, PERSON, { id, text });
          }
          const pack = await context(board, id, budget);
          expect(pack.size).toBeLessThanOrEqual(budget);
        },
      ),
      { numRuns: 25 },
    );
  });

  it('works on an archived ticket, and refuses one that does not exist', async () => {
    const board = testBoard();
    const error = await board.refuse(ticketContext, AGENT, { id: 'GEN-404' });
    expect(error.code).toBe('NOT_FOUND');
    expect((await board.refuse(ticketContext, AGENT, { id: '1', budget: 10 })).code).toBe(
      'INVALID_INPUT',
    );
  });
});

describe('ticket.context: what the project learned', () => {
  /** A board with these files in `.clara` beside its config. */
  function seeded(files: Record<string, string>): TestBoard {
    return testBoard({}, { files: { 'config.json': serializeConfig(makeConfig()), ...files } });
  }

  /** A checkout that knows one branch, which changed these files. */
  function repoWith(branch: string, paths: string[]): RepoReader {
    return {
      async changes(base, asked) {
        if (asked !== branch) return undefined;
        const files = paths.map((path) => ({ path, added: 3, removed: 1 }));
        return { base, branch, files, diff: { text: '', cut: false } };
      },
    };
  }

  it('carries the accepted notes that bear on the ticket, says why, and leaves drafts out', async () => {
    const board = seeded({
      'playbooks/send-sign-in-mail.md':
        '# Send sign-in mail\n\nUse the outbox; never call the provider inline.\n',
      'docs/decisions/billing-in-cents.md': '# Money is whole cents\n\nNo floats.\n',
      'docs/conventions.md': '# Conventions\n\nTests sit next to the code they test.\n',
    });
    const id = await board.create('Add email sign-in', { labels: ['auth'] });
    const decision = await board.run(knowledgePropose, AGENT, {
      kind: 'decision',
      title: 'Sign-in links last fifteen minutes',
      body: 'Long enough to switch to the mail app, short enough that a forwarded link is dead.',
      tickets: [id],
    });
    await board.run(knowledgeAccept, PERSON, { kind: 'decision', name: decision.value.note.name });
    await board.run(knowledgePropose, AGENT, {
      kind: 'playbook',
      title: 'Seed the auth tables',
      body: 'Run `npm run seed:auth`.',
      labels: ['auth'],
    });
    await board.storage.commit(
      [
        {
          type: 'write',
          path: 'playbooks/auth-errors.md',
          content:
            '---\ntitle: Auth errors\nlabels: [auth]\n---\nAnswer 401 with a code, never a stack.\n',
        },
      ],
      'Write a playbook',
    );

    const pack = await context(board, id);
    expect(pack.knowledge).toEqual([
      {
        kind: 'decision',
        name: 'sign-in-links-last-fifteen-minutes',
        title: 'Sign-in links last fifteen minutes',
        why: [`names ${id}`],
        text: 'Long enough to switch to the mail app, short enough that a forwarded link is dead.',
      },
      {
        kind: 'playbook',
        name: 'auth-errors',
        title: 'Auth errors',
        why: ['label auth'],
        text: 'Answer 401 with a code, never a stack.',
      },
    ]);
    expect(pack.conventions).toBe('# Conventions\n\nTests sit next to the code they test.');
    expect(pack.omitted).toEqual([]);
  });

  it('lists the files each dependency changed, and finds the notes about them', async () => {
    const board = seeded({
      'playbooks/token-storage.md':
        '---\ntitle: Token storage\nfiles: [src/auth/]\n---\nHash before you store.\n',
    });
    const branch = 'clara/GEN-1-store-sign-in-tokens';
    board.session.repo = repoWith(branch, ['src/auth/tokens.ts', 'migrations/0007_tokens.sql']);
    const store = await board.create('Store sign-in tokens');
    await board.run(ticketClaim, OTHER_AGENT, { id: store });
    await board.run(ticketComplete, OTHER_AGENT, {
      id: store,
      summary: 'Tokens live in the sessions table, hashed.',
      commit: COMMIT,
      branch,
    });
    const handedIn = (await board.events()).find((event) => event.kind === 'completed');
    expect(handedIn?.data?.files).toEqual(['src/auth/tokens.ts', 'migrations/0007_tokens.sql']);
    await board.run(ticketApprove, PERSON, { id: store });

    const id = await board.create('Add email sign-in', { depends_on: [store] });
    const pack = await context(board, id);
    expect(pack.dependencies[0]?.files).toEqual([
      'src/auth/tokens.ts',
      'migrations/0007_tokens.sql',
    ]);
    expect(pack.knowledge.map(({ name, why }) => ({ name, why }))).toEqual([
      { name: 'token-storage', why: ['src/auth/'] },
    ]);
  });

  it('records no files when the checkout cannot read the branch', async () => {
    const board = testBoard();
    board.session.repo = repoWith('clara/elsewhere', ['src/a.ts']);
    const id = await board.create('Store sign-in tokens');
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketComplete, AGENT, { id, summary: 'Done.', branch: 'clara/GEN-1-tokens' });
    const handedIn = (await board.events()).find((event) => event.kind === 'completed');
    expect(handedIn?.data).not.toHaveProperty('files');
  });

  it('keeps the five most relevant notes, and counts the rest', async () => {
    const files: Record<string, string> = {};
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      files[`playbooks/auth-${n}.md`] = `---\ntitle: Auth ${n}\nlabels: [auth]\n---\nStep ${n}.\n`;
    }
    const board = seeded(files);
    const id = await board.create('Add email sign-in', { labels: ['auth'] });
    const pack = await context(board, id);
    expect(pack.knowledge.map((note) => note.name)).toEqual([
      'auth-1',
      'auth-2',
      'auth-3',
      'auth-4',
      'auth-5',
    ]);
    expect(pack.omitted).toEqual(['2 less relevant playbooks and decisions']);
  });

  it('cuts a long note to its share, and stays within the budget', async () => {
    const step = 'Run the migration, then check the sessions table has the new column. ';
    const board = seeded({
      'playbooks/migrations.md': `---\ntitle: Migrations\nlabels: [db]\n---\n${step.repeat(60)}\n`,
      'docs/conventions.md': step.repeat(40),
    });
    const id = await board.create('Add the sessions table', { labels: ['db'] });
    const pack = await context(board, id, 4_000);
    expect(pack.size).toBeLessThanOrEqual(4_000);
    const [note] = pack.knowledge;
    expect(note?.text.length).toBeLessThanOrEqual(2_000);
    expect(note?.text.endsWith('\n[…]')).toBe(true);
    expect(pack.omitted).toContain('the rest of the playbook migrations');
  });
});

describe('ticket.context: what the brain holds (D-171)', () => {
  function seeded(files: Record<string, string>): TestBoard {
    return testBoard({}, { files: { 'config.json': serializeConfig(makeConfig()), ...files } });
  }

  async function note(board: TestBoard, path: string, text: string) {
    await board.run(brainWrite, PERSON, { path, text });
  }

  it('carries the status now and the notes that link to the ticket or its epic, most linked first', async () => {
    const board = seeded({
      'docs/status.md': '# Status\n\n## Now\n\nSign-in ships this week.\n\n## Next\n\nBilling.\n',
    });
    const epic = await board.create('Passwordless sign-in', { type: 'epic' });
    const id = await board.create('Add email sign-in', { epic });
    await note(
      board,
      'meetings/2026-11-20-planning.md',
      `# Sprint 2 planning\n\nWe agreed [[${id}]] sends links from the EU region.\n`,
    );
    await note(
      board,
      'notes/sign-in.md',
      `# Sign-in notes\n\nThe epic [[${epic}]] keeps links short-lived.\n`,
    );
    await note(board, 'notes/unrelated.md', '# Lunch\n\nTacos on Friday.\n');
    const pack = await context(board, id);
    expect(pack.now).toBe('Sign-in ships this week.');
    expect(pack.brain.map((note) => note.path)).toEqual([
      'meetings/2026-11-20-planning.md',
      'notes/sign-in.md',
    ]);
    expect(pack.brain[0]?.why).toEqual([`links to ${id}`]);
    expect(pack.brain[0]?.text).toContain('EU region');
  });

  it('finds notes by the title’s words and the labels, and leaves the board’s own files to the pack', async () => {
    const board = seeded({
      'notes/sessions.md': '---\ntags: [db]\n---\n# Sessions\n\nKeep sessions in Postgres.\n',
      'notes/emails.md': '# Emails\n\nThe email provider rate-limits at ten a second.\n',
      'docs/decisions/0001-postgres.md':
        '---\nstatus: accepted\n---\n# Use Postgres\n\nThe email sender writes to Postgres.\n',
    });
    const id = await board.create('Rate-limit the email sender', { labels: ['db'] });
    const pack = await context(board, id);
    const paths = pack.brain.map((note) => note.path);
    expect(paths).toContain('notes/sessions.md');
    expect(paths).toContain('notes/emails.md');
    expect(paths).not.toContain('docs/decisions/0001-postgres.md');
  });

  it('has nothing from the brain on a board without notes, and the Markdown leaves the section out', async () => {
    const board = seeded({});
    const id = await board.create('Add email sign-in');
    const pack = await context(board, id);
    expect(pack.brain).toEqual([]);
    expect(pack.now).toBeUndefined();
  });

  it('keeps four notes, counts the rest, and stays within the budget', async () => {
    const board = seeded({});
    const id = await board.create('Add email sign-in');
    for (const n of [1, 2, 3, 4, 5, 6]) {
      await note(board, `notes/n${n}.md`, `# Note ${n}\n\n[[${id}]] ${'detail '.repeat(300)}\n`);
    }
    const pack = await context(board, id, 6_000);
    expect(pack.size).toBeLessThanOrEqual(6_000);
    expect(pack.brain.length).toBeLessThanOrEqual(4);
    expect(pack.omitted.join(' ')).toMatch(/less relevant note/);
  });
});

describe('ticket.review', () => {
  const OTHER = 'aaaaaaa1be04d1c58e6a0f2b9d4e7c1a5b8f6e20';
  const run = (commit: string, passed = true) => ({
    commit,
    results: [
      {
        name: 'test',
        passed,
        exit_code: passed ? 0 : 1,
        duration_ms: 4200,
        tail: passed ? 'ok' : '1 failed: links expire',
      },
    ],
  });

  async function handedIn(board: TestBoard) {
    const id = await board.create('Add email sign-in', {
      description: 'Send a link that signs the person in.',
      criteria: ['Links expire after 15 minutes', 'A used link cannot be used again'],
    });
    await board.run(ticketClaim, AGENT, { id });
    await board.run(verifyRecord, AGENT, { id, ...run(OTHER, false) });
    await board.run(verifyRecord, AGENT, { id, ...run(COMMIT) });
    await board.run(ticketComplete, AGENT, {
      id,
      summary: 'Links expire, and a used one is refused.',
      commit: COMMIT,
      branch: 'clara/GEN-1-add-email-sign-in',
    });
    // A later run on another commit is not about the work handed in.
    await board.run(verifyRecord, PERSON, { id, ...run(OTHER, false) });
    return id;
  }

  it('shows what was handed in, and the checks on the very commit handed in', async () => {
    const board = boardWithIdea();
    const id = await handedIn(board);
    const review = (await board.run(ticketReview, PERSON, { id })).value;
    expect(review.ticket).toMatchObject({ id, status: 'in_review', assignee: AGENT });
    expect(review.ticket).not.toHaveProperty('body');
    expect(review.description).toBe('Send a link that signs the person in.');
    expect(review.criteria.map((criterion) => criterion.text)).toEqual([
      'Links expire after 15 minutes',
      'A used link cannot be used again',
    ]);
    expect(review.handed_in).toEqual({
      ts: expect.any(String),
      actor: AGENT,
      summary: 'Links expire, and a used one is refused.',
      commit: COMMIT,
      branch: 'clara/GEN-1-add-email-sign-in',
    });
    expect(review.checks).toMatchObject({ commit: COMMIT, passed: true, missing: [] });
    // The board keeps nothing of a passing check's output.
    expect(review.checks?.results).toEqual([
      { name: 'test', passed: true, exit_code: 0, duration_ms: 4200, tail: '' },
    ]);
    expect(review.reviews).toEqual([]);
  });

  it('lists what reviewers said since the latest hand-in, oldest first', async () => {
    const board = boardWithIdea();
    const id = await handedIn(board);
    await board.run(ticketRequestChanges, PERSON, { id, note: 'Say when a link expired.' });
    const next = 'bbbbbbb1be04d1c58e6a0f2b9d4e7c1a5b8f6e20';
    await board.run(verifyRecord, AGENT, { id, ...run(next) });
    await board.run(ticketComplete, AGENT, { id, summary: 'Now it says so.', commit: next });
    await board.run(ticketComment, OTHER_PERSON, { id, text: 'Reads well.' });
    await board.run(ticketApprove, PERSON, { id, note: 'Ship it.' });

    const review = (await board.run(ticketReview, AGENT, { id })).value;
    expect(review.handed_in).toMatchObject({ summary: 'Now it says so.', commit: next });
    expect(review.checks).toMatchObject({ commit: next, passed: true });
    // The branch is the ticket's when the latest hand-in did not name one.
    expect(review.handed_in?.branch).toBe('clara/GEN-1-add-email-sign-in');
    expect(review.reviews.map(({ actor, verdict, note }) => ({ actor, verdict, note }))).toEqual([
      { actor: OTHER_PERSON, verdict: 'commented', note: 'Reads well.' },
      { actor: PERSON, verdict: 'approved', note: 'Ship it.' },
    ]);
  });

  it('judges the checks by the board as it is now, and shows nothing for no hand-in', async () => {
    const board = boardWithIdea();
    const fresh = await board.create('Nothing yet');
    const untouched = (await board.run(ticketReview, PERSON, { id: fresh })).value;
    expect(untouched.handed_in).toBeUndefined();
    expect(untouched.checks).toBeUndefined();
    expect(untouched.reviews).toEqual([]);

    const id = await handedIn(board);
    const lint = { name: 'lint', run: 'npm run lint', timeout_s: 60 };
    await board.run(configSet, PERSON, { key: 'checks', value: [...CHECKS, lint] });
    const review = (await board.run(ticketReview, PERSON, { id })).value;
    // A check added since the run has no result, so the run passes nothing now.
    expect(review.checks).toMatchObject({ commit: COMMIT, passed: false, missing: ['lint'] });
  });

  it('refuses a ticket that is not there', async () => {
    const board = boardWithIdea();
    expect((await board.refuse(ticketReview, PERSON, { id: 'GEN-404' })).code).toBe('NOT_FOUND');
  });
});

describe('cutText', () => {
  it('cuts at a line break near the end, and marks the cut', () => {
    const text = `${'a'.repeat(300)}\n${'b'.repeat(300)}`;
    expect(cutText(text, 400)).toBe(`${'a'.repeat(300)}\n[…]`);
    expect(cutText('short', 400)).toBe('short');
  });

  it('never splits a character in two', () => {
    const text = '😀'.repeat(300);
    for (let limit = 10; limit < 40; limit++) {
      const cut = cutText(text, limit);
      expect(cut.length).toBeLessThanOrEqual(limit);
      expect(cut.replace('\n[…]', '')).toMatch(/^(?:😀)*$/u);
    }
  });
});

describe('project.standup', () => {
  it('reports what was finished in the span and what is in flight now', async () => {
    const board = testBoard();
    const old = await delivered(board, 'Store sign-in tokens', 'Tokens are stored.');
    board.env.advance(3 * 24 * 3600_000);
    const recent = await delivered(board, 'Send mail through the provider', 'Mail sends.');
    const review = await board.create('Add email sign-in');
    await board.run(ticketClaim, AGENT, { id: review });
    await board.run(ticketComplete, AGENT, { id: review, summary: 'Links send.' });
    const working = await board.create('Expire old links');
    await board.run(ticketClaim, AGENT, { id: working });
    const stuck = await board.create('Choose a mail provider');
    await board.run(ticketClaim, OTHER_AGENT, { id: stuck });
    await board.run(ticketBlock, OTHER_AGENT, {
      id: stuck,
      reason: 'Two providers fit',
      question: 'Which provider do we use?',
    });
    board.env.advance(3 * 3600_000);

    const report = (await board.run(projectStandup, PERSON, { since: '24h' })).value;
    expect(report.since).toBe('24h');
    expect(report.done.map((ticket) => ticket.id)).toEqual([recent]);
    expect(report.in_review.map((ticket) => ticket.id)).toEqual([review]);
    expect(report.in_progress.map((ticket) => ticket.id)).toEqual([working]);
    expect(report.blocked.map((ticket) => ticket.id)).toEqual([stuck]);
    // Three hours without news is longer than the two the board allows.
    expect(report.stale).toEqual([working]);

    const week = (await board.run(projectStandup, PERSON, { since: '1w' })).value;
    expect(week.done.map((ticket) => ticket.id)).toEqual([recent, old]);
  });

  it('refuses a span it cannot read', async () => {
    const board = testBoard();
    for (const since of ['0h', '24', '3 days', '-1d', '1y']) {
      const error = await board.refuse(projectStandup, PERSON, { since });
      expect(error.code, since).toBe('INVALID_INPUT');
    }
  });
});

describe('ticket.list', () => {
  it('says what each listed ticket still waits for', async () => {
    const board = testBoard();
    const store = await delivered(board, 'Store sign-in tokens', 'Tokens are stored.');
    const mail = await board.create('Send mail through the provider');
    const id = await board.create('Add email sign-in', { depends_on: [store, mail] });

    const listed = (await board.run(ticketList, AGENT, {})).value;
    expect(listed.waiting).toEqual({ [id]: [mail] });
  });
});
