import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import { parseTicket, serializeTicket } from '../../../library/format/ticket.js';
import type { Ticket } from '../../../library/model/types.js';
import { fixture } from '../../helpers/fixtures.js';

function parseError(text: string): ClaraError {
  try {
    parseTicket(text);
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error('expected parseTicket to throw');
}

const SPEC_BODY = [
  'People sign in with an email and a one-time code. No passwords.',
  '',
  '## Acceptance criteria',
  '',
  '- [x] Requesting a code sends one email, limited to 5 per hour',
  '- [ ] A correct code creates a session that lasts 30 days',
  '- [ ] A wrong or expired code shows a clear error',
  '',
  '## Handoff',
  '',
  'The code-request endpoint is done and tested. Next: session creation in',
  'src/auth/session.ts. The mailer is stubbed in tests with MAIL_TRANSPORT=memory.',
].join('\n');

const specTicket: Ticket = {
  id: 'GEN-12',
  title: 'Add email sign-in',
  type: 'story',
  status: 'in_progress',
  priority: 'p1',
  points: 3,
  assignee: 'agent:claude',
  labels: ['auth', 'backend'],
  epic: 'GEN-4',
  sprint: 'S2',
  depends_on: ['GEN-9'],
  links: { relates: [], duplicates: [] },
  rank: '',
  branch: 'clara/gen-12-add-email-sign-in',
  created: '2026-11-16T18:02:11Z',
  updated: '2026-11-17T09:40:03Z',
  started: '2026-11-17T09:31:55Z',
  body: SPEC_BODY,
};

describe('the ticket file format', () => {
  it('reads the ticket from the specification', () => {
    expect(parseTicket(fixture('format/ticket-spec.md'))).toEqual(specTicket);
  });

  it('writes the ticket from the specification byte for byte', () => {
    expect(serializeTicket(specTicket)).toBe(fixture('format/ticket-spec.md'));
  });

  it.each(['ticket-spec.md', 'ticket-full.md', 'ticket-minimal.md'])(
    'reads and writes %s without changing a byte',
    (name) => {
      const golden = fixture(`format/${name}`);
      expect(serializeTicket(parseTicket(golden))).toBe(golden);
    },
  );

  it('reads every field of a full ticket', () => {
    const ticket = parseTicket(fixture('format/ticket-full.md'));
    expect(ticket).toMatchObject({
      id: 'GEN-40',
      title: 'Fix: sign-in fails when the code starts with 0',
      type: 'bug',
      status: 'blocked',
      priority: 'p0',
      points: 0.5,
      assignee: 'sherwin',
      labels: ['auth', 'good first issue', 'c#', 'area:auth'],
      epic: 'GEN-4',
      parent: 'GEN-12',
      sprint: 'S2',
      release: 'v0.2.0',
      depends_on: ['GEN-9', 'GEN-12'],
      links: { relates: ['GEN-7'], duplicates: ['GEN-3'] },
      due: '2026-12-01',
      rank: 'hzzz',
      branch: 'clara/gen-40-fix-leading-zero',
      pr: '128',
      blocked_reason: "Waiting on the mail provider's sandbox key",
      blocked_question: 'Which provider: Postmark or SES?',
      extra: {
        estimate_source: 'planning poker',
        customer: { name: 'Acme', seats: 40 },
        reports: [{ from: 'support', count: 3 }],
      },
    });
  });
});

describe('reading a ticket a person wrote', () => {
  it('fills in what was left out', () => {
    const ticket = parseTicket(
      '---\nid: GEN-1\ntitle: Write the README\ncreated: 2026-11-16T18:02:11Z\n---\n',
    );
    expect(ticket).toEqual({
      id: 'GEN-1',
      title: 'Write the README',
      type: 'task',
      status: 'backlog',
      priority: 'p2',
      labels: [],
      depends_on: [],
      links: { relates: [], duplicates: [] },
      rank: '',
      created: '2026-11-16T18:02:11Z',
      updated: '2026-11-16T18:02:11Z',
      body: '',
    });
  });

  it('accepts ordinary YAML: comments, block lists, quotes, Windows line endings', () => {
    const text = [
      '---',
      'id: GEN-7   # the mailer',
      "title: 'Send the code by email'",
      'labels:',
      '  - auth',
      '  - auth',
      '  - backend',
      'assignee:',
      'pr: 128',
      'created: 2026-11-16T20:02:11+02:00',
      'updated: 2026-11-16T18:30:00.250Z',
      '---',
      '',
      'Body.',
      '',
    ].join('\r\n');
    const ticket = parseTicket(text);
    expect(ticket.title).toBe('Send the code by email');
    expect(ticket.labels).toEqual(['auth', 'backend']);
    expect(ticket.assignee).toBeUndefined();
    expect(ticket.pr).toBe('128');
    expect(ticket.created).toBe('2026-11-16T18:02:11Z');
    expect(ticket.updated).toBe('2026-11-16T18:30:00Z');
    expect(ticket.body).toBe('Body.');
  });

  it('removes repeated ids from dependencies and links', () => {
    const ticket = parseTicket(
      [
        '---',
        'id: GEN-7',
        'title: T',
        'depends_on: [GEN-1, GEN-2, GEN-1]',
        'links:',
        '  relates: [GEN-3, GEN-3]',
        'started: 2026-11-17T10:00:00+01:00',
        'completed: 2026-11-18T10:00:00+01:00',
        'created: 2026-11-16T18:02:11Z',
        '---',
        '',
      ].join('\n'),
    );
    expect(ticket.depends_on).toEqual(['GEN-1', 'GEN-2']);
    expect(ticket.links).toEqual({ relates: ['GEN-3'], duplicates: [] });
    expect(ticket.started).toBe('2026-11-17T09:00:00Z');
    expect(ticket.completed).toBe('2026-11-18T09:00:00Z');
  });

  it('keeps where a ticket came from, and refuses an origin that names no source', () => {
    const text =
      '---\nid: GEN-8\ntitle: T\norigin: jira:ABC-12\ncreated: 2026-11-16T18:02:11Z\n---\n';
    const ticket = parseTicket(text);
    expect(ticket.origin).toBe('jira:ABC-12');
    expect(serializeTicket(ticket)).toContain('origin: jira:ABC-12\n');
    expect(parseTicket(serializeTicket(ticket))).toEqual(ticket);
    const error = parseError(text.replace('jira:ABC-12', 'ABC-12'));
    expect(error.message).toContain('origin:');
  });

  it('says which fields are wrong', () => {
    const error = parseError(
      '---\nid: GEN-1\ntitle: T\nstatus: doing\npoints: lots\ncreated: 2026-11-16T18:02:11Z\n---\n',
    );
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toContain("The ticket's front matter is not valid.");
    expect(error.message).toContain('status:');
    expect(error.message).toContain('points:');
  });

  it('explains a title that YAML read as a number', () => {
    const error = parseError('---\nid: GEN-1\ntitle: 404\ncreated: 2026-11-16T18:02:11Z\n---\n');
    expect(error.message).toContain('title:');
    expect(error.hint).toContain('needs quotes');
  });

  it('refuses a file with no front matter or with broken YAML', () => {
    expect(parseError('# Just a note\n').message).toBe('The ticket file has no front matter.');
    expect(parseError('---\ntitle: "open\n---\n').message).toContain('not valid YAML');
  });
});

describe('writing a ticket', () => {
  it('leaves out empty lists, an empty rank and unset fields', () => {
    const text = serializeTicket({
      id: 'GEN-2',
      title: 'T',
      type: 'task',
      status: 'todo',
      priority: 'p3',
      labels: [],
      depends_on: [],
      links: { relates: [], duplicates: ['GEN-1'] },
      rank: '',
      created: '2026-11-16T18:02:11Z',
      updated: '2026-11-16T18:02:11Z',
      body: '',
    });
    expect(text).toBe(
      [
        '---',
        'id: GEN-2',
        'title: T',
        'type: task',
        'status: todo',
        'priority: p3',
        'links:',
        '  duplicates: [GEN-1]',
        'created: 2026-11-16T18:02:11Z',
        'updated: 2026-11-16T18:02:11Z',
        '---',
        '',
      ].join('\n'),
    );
  });

  it('quotes text a YAML reader would take for something else, and reads it back', () => {
    const hostile: Ticket = {
      ...specTicket,
      title: 'null',
      labels: ['true', '2fa', 'on'],
      blocked_reason: '--- # not a fence\nsecond line: "quoted"',
      blocked_question: '[x] {y}',
      body: '---\nA rule at the top of the body.\n\n---\nid: FAKE-1\n---',
    };
    const text = serializeTicket(hostile);
    expect(text).toContain('title: "null"');
    expect(text).toContain('labels: ["true", "2fa", "on"]');
    expect(parseTicket(text)).toEqual(hostile);
  });

  it('gives the same bytes however the object was built', () => {
    const shuffled = Object.fromEntries(Object.entries(specTicket).reverse()) as unknown as Ticket;
    expect(serializeTicket(shuffled)).toBe(serializeTicket(specTicket));
  });
});
