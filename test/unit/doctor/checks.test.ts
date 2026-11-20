import { describe, expect, it } from 'vitest';
import {
  badRanks,
  type DoctorInput,
  diagnose,
  duplicateCreations,
  epicDrift,
  type Finding,
  missingGitLines,
  rehomedCreations,
  staleClaims,
} from '../../../library/doctor/checks.js';
import { GITATTRIBUTES_TEXT, GITIGNORE_TEXT } from '../../../library/format/paths.js';
import type { Event, Release, Ticket } from '../../../library/model/types.js';
import { byId, makeConfig, makeSprint, makeTicket } from '../../helpers/factory.js';

const NOW = new Date('2026-11-16T12:00:00Z');

let counter = 0;
function event(kind: string, ticket: string | undefined, extra: Partial<Event> = {}): Event {
  counter += 1;
  return {
    v: 1,
    id: `01J${String(counter).padStart(5, '0')}`,
    ts: '2026-11-16T09:00:00Z',
    actor: 'sherwin',
    kind,
    ...(ticket === undefined ? {} : { ticket }),
    ...extra,
  };
}

/** The log a board of these tickets has when nothing went wrong: one creation each. */
function createdFor(tickets: readonly Ticket[]): Event[] {
  return tickets.map((ticket) =>
    event('created', ticket.id, {
      ts: ticket.created,
      data: {
        title: ticket.title,
        status: ticket.status,
        ...(ticket.assignee === undefined ? {} : { assignee: ticket.assignee }),
        ...(ticket.sprint === undefined ? {} : { sprint: ticket.sprint }),
      },
    }),
  );
}

/** A healthy board of these tickets, with any part replaced. */
function input(tickets: readonly Ticket[], overrides: Partial<DoctorInput> = {}): DoctorInput {
  return {
    config: makeConfig(),
    tickets: byId(tickets),
    archived: new Map(),
    sprints: new Map(),
    releases: new Map(),
    problems: [],
    events: createdFor(tickets),
    conflicts: [],
    gitignore: GITIGNORE_TEXT,
    gitattributes: GITATTRIBUTES_TEXT,
    now: NOW,
    ...overrides,
  };
}

const codes = (findings: readonly Finding[]) => findings.map((finding) => finding.code);

describe('ids handed out twice', () => {
  it('lists each id two creations used, oldest first, and ids in order', () => {
    const later = event('created', 'GEN-7', { ts: '2026-11-16T10:00:00Z', id: '01A' });
    const earlier = event('created', 'GEN-7', { ts: '2026-11-16T09:00:00Z', id: '01Z' });
    const tie = event('created', 'GEN-7', { ts: '2026-11-16T09:00:00Z', id: '01B' });
    const other = [event('created', 'GEN-3'), event('created', 'GEN-3')];
    expect(duplicateCreations([later, earlier, tie, ...other, event('created', 'GEN-9')])).toEqual([
      { ticket: 'GEN-3', events: other },
      { ticket: 'GEN-7', events: [tie, earlier, later] },
    ]);
  });

  it('leaves out a creation a renumber moved, and one that was undone', () => {
    const first = event('created', 'GEN-2');
    const second = event('created', 'GEN-2');
    const third = event('created', 'GEN-2');
    const renumbered = event('renumbered', 'GEN-3', { data: { from: 'GEN-2', event: second.id } });
    const undone = event('undone', undefined, { data: { events: [third.id] } });
    expect(rehomedCreations([renumbered, event('renumbered', 'GEN-4')])).toEqual(
      new Set([second.id]),
    );
    expect(duplicateCreations([first, second, third, renumbered, undone])).toEqual([]);
  });

  it('offers to rebuild the ticket without a file, and leaves it to the conflict when there is one', () => {
    const ticket = makeTicket({ id: 'GEN-2', created: '2026-11-16T09:00:00Z' });
    const events = [
      ...createdFor([ticket]),
      event('created', 'GEN-2', { ts: '2026-11-16T09:05:00Z', actor: 'bharat', data: {} }),
    ];
    const [finding] = diagnose(input([ticket], { events }));
    expect(finding).toMatchObject({
      code: 'duplicate_id',
      severity: 'error',
      ticket: 'GEN-2',
      message:
        'GEN-2 was created twice, on two branches: "Add email sign-in" by sherwin and a ticket by bharat. Only one has a file.',
    });
    expect(finding?.fix).toContain('new number');

    // Neither creation matches the file: doctor cannot tell which is lost.
    const strange = makeTicket({ id: 'GEN-2', created: '2026-11-16T11:00:00Z' });
    const unsure = diagnose(input([strange], { events }));
    expect(unsure.find((found) => found.code === 'duplicate_id')?.fix).toBeUndefined();

    const conflicts = [{ path: 'tickets/GEN-2.md', kind: 'ticket' as const }];
    expect(codes(diagnose(input([], { events, conflicts })))).toEqual(['merge_conflict']);
  });
});

describe('files', () => {
  it('says what can be fixed for each kind of conflicted file', () => {
    const conflicts = [
      { path: 'activity/2026-11.jsonl', kind: 'log' as const },
      { path: 'archive/GEN-4.md', kind: 'ticket' as const },
      { path: 'views/mine.json', kind: 'other' as const },
    ];
    const problems = [
      { path: 'views/mine.json', message: 'views/mine.json is not JSON.', hint: 'Fix it.' },
      { path: 'sprints/S1.md', message: 'sprints/S1.md has no front matter.', hint: 'Add it.' },
    ];
    const findings = diagnose(input([], { conflicts, problems }));
    expect(
      findings.map((finding) => [finding.code, finding.path, finding.fix !== undefined]),
    ).toEqual([
      ['merge_conflict', 'activity/2026-11.jsonl', true],
      ['merge_conflict', 'archive/GEN-4.md', true],
      ['merge_conflict', 'views/mine.json', false],
      ['unreadable_file', 'sprints/S1.md', false],
    ]);
  });
});

describe('the log and the files', () => {
  it('describes every way they can disagree', () => {
    const edited = makeTicket({ id: 'GEN-1', status: 'done', assignee: 'bharat' });
    const unlogged = makeTicket({ id: 'GEN-2' });
    const events = [
      ...createdFor([makeTicket({ id: 'GEN-1' })]),
      event('created', 'GEN-3', { data: { status: 'todo' } }),
    ];
    const findings = diagnose(input([edited, unlogged], { events }));
    expect(findings.map((finding) => finding.message)).toEqual([
      'GEN-1: the file says status is done, the log says todo. GEN-1: the file says assignee is bharat, the log says nothing.',
      'GEN-2 has a file but the log never created it.',
      'The log has GEN-3, but its file is gone.',
    ]);
    expect(new Set(codes(findings))).toEqual(new Set(['replay_mismatch']));
  });

  it('compares archived tickets too', () => {
    const archived = makeTicket({ id: 'GEN-1' });
    const events = createdFor([archived]);
    expect(codes(diagnose(input([], { archived: byId([archived]), events })))).toEqual([
      'replay_mismatch',
    ]);
    events.push(event('archived', 'GEN-1'));
    expect(diagnose(input([], { archived: byId([archived]), events }))).toEqual([]);
  });
});

describe('claims, references and loops', () => {
  it('finds agent claims gone quiet, in id order', () => {
    const quiet = { status: 'in_progress' as const, updated: '2026-11-16T08:00:00Z' };
    const tickets = [
      makeTicket({ id: 'GEN-9', assignee: 'agent:codex', ...quiet }),
      makeTicket({ id: 'GEN-2', assignee: 'agent:claude', ...quiet }),
      makeTicket({ id: 'GEN-3', assignee: 'sherwin', ...quiet }),
      makeTicket({
        id: 'GEN-4',
        assignee: 'agent:claude',
        status: 'in_progress',
        updated: '2026-11-16T11:00:00Z',
      }),
    ];
    const config = makeConfig({ stale_after_minutes: 120 });
    expect(
      staleClaims({ tickets: byId(tickets), config, now: NOW }).map((ticket) => ticket.id),
    ).toEqual(['GEN-2', 'GEN-9']);
    const found = diagnose(input(tickets, { config })).filter((f) => f.code === 'stale_claim');
    expect(found[0]?.message).toBe(
      'agent:claude has held GEN-2 since 2026-11-16T08:00:00Z with nothing logged for over 120 minutes.',
    );
  });

  it('lists every reference to something not on the board', () => {
    const ticket = makeTicket({
      id: 'GEN-1',
      epic: 'GEN-40',
      parent: 'GEN-41',
      depends_on: ['GEN-2', 'GEN-42'],
      links: { relates: ['GEN-43'], duplicates: ['GEN-3'] },
      sprint: 'S9',
      release: 'v9',
    });
    const fine = makeTicket({ id: 'GEN-5', sprint: 'S1', release: 'v1' });
    const release: Release = { id: 'v1', status: 'planned', created: NOW.toISOString(), body: '' };
    const findings = diagnose(
      input([ticket, makeTicket({ id: 'GEN-2' }), fine], {
        archived: byId([makeTicket({ id: 'GEN-3' })]),
        events: [
          ...createdFor([ticket, makeTicket({ id: 'GEN-2' }), fine]),
          ...createdFor([makeTicket({ id: 'GEN-3' })]),
          event('archived', 'GEN-3'),
        ],
        sprints: new Map([['S1', makeSprint({ id: 'S1' })]]),
        releases: new Map([['v1', release]]),
        problems: [{ path: 'tickets/GEN-43.md', message: 'Broken.', hint: 'Fix it.' }],
      }),
    );
    expect(findings.filter((f) => f.code === 'dangling_reference')).toEqual([
      expect.objectContaining({
        ticket: 'GEN-1',
        message:
          'GEN-1 points at what is not on the board: epic GEN-40, parent GEN-41, depends_on GEN-42, sprint S9, release v9.',
      }),
    ]);
  });

  it('reports each loop once, for dependencies and for parents', () => {
    const tickets = [
      makeTicket({ id: 'GEN-1', depends_on: ['GEN-2'] }),
      makeTicket({ id: 'GEN-2', depends_on: ['GEN-1'] }),
      makeTicket({ id: 'GEN-3', parent: 'GEN-4' }),
      makeTicket({ id: 'GEN-4', parent: 'GEN-3' }),
      makeTicket({ id: 'GEN-5', parent: 'GEN-1' }),
    ];
    const loops = diagnose(input(tickets)).filter((f) => f.code === 'dependency_cycle');
    expect(loops.map((loop) => [loop.message, loop.hint])).toEqual([
      [
        'These tickets depend on each other in a loop: GEN-1 > GEN-2 > GEN-1.',
        'None of them can ever be ready. Remove one dependency with `clara link`.',
      ],
      [
        'These tickets are parents of each other in a loop: GEN-3 > GEN-4 > GEN-3.',
        'Remove one parent with `clara edit`.',
      ],
    ]);
  });
});

describe('epics, ranks and git', () => {
  it('finds epics left behind both ways, unless epics are set not to follow', () => {
    const tickets = [
      makeTicket({ id: 'GEN-1', type: 'epic', status: 'todo' }),
      makeTicket({ id: 'GEN-2', epic: 'GEN-1', status: 'done' }),
      makeTicket({ id: 'GEN-3', type: 'epic', status: 'done' }),
      makeTicket({ id: 'GEN-4', epic: 'GEN-3', status: 'todo' }),
      makeTicket({ id: 'GEN-5', type: 'epic', status: 'todo' }),
    ];
    const findings = diagnose(input(tickets)).filter((f) => f.code === 'epic_status');
    expect(findings.map((finding) => [finding.message, finding.fix])).toEqual([
      ['Every ticket in epic GEN-1 is done, but the epic is todo.', 'Moves GEN-1 to done.'],
      ['Epic GEN-3 is done, but one of its tickets is open again.', 'Moves GEN-3 to in_progress.'],
    ]);
    const config = makeConfig();
    const off = { ...config, automations: { ...config.automations, epic_auto_done: false } };
    expect(epicDrift({ tickets: byId(tickets), config: off })).toEqual([]);
  });

  it('lists every ticket with a rank Clara cannot place beside, in one finding', () => {
    const tickets = [
      makeTicket({ id: 'GEN-3', rank: 'a0' }),
      makeTicket({ id: 'GEN-1', rank: 'A1' }),
      makeTicket({ id: 'GEN-2', rank: 'i001' }),
    ];
    expect(badRanks(byId(tickets)).map((ticket) => ticket.id)).toEqual(['GEN-1', 'GEN-3']);
    const ranks = diagnose(input(tickets)).filter((f) => f.code === 'rank');
    expect(ranks.map((finding) => finding.message)).toEqual([
      '2 ticket(s) have a rank Clara cannot place others beside: GEN-1, GEN-3.',
    ]);
  });

  it('names the git lines that are missing, whatever else the files hold', () => {
    expect(missingGitLines('.gitignore', null)).toEqual(['.cache/', '.local/']);
    expect(missingGitLines('.gitignore', 'node_modules/\n  .local/  \n')).toEqual(['.cache/']);
    expect(missingGitLines('.gitattributes', GITATTRIBUTES_TEXT)).toEqual([]);
    const findings = diagnose(input([], { gitignore: null, gitattributes: '* text=auto\n' }));
    expect(findings.map((finding) => [finding.path, finding.message, finding.fix])).toEqual([
      [
        '.gitattributes',
        '`.clara/.gitattributes` does not tell git to merge the activity log line by line.',
        'Adds `activity/*.jsonl merge=union`.',
      ],
      [
        '.gitignore',
        '`.clara/.gitignore` does not leave out .cache/ and .local/.',
        'Adds `.cache/` and `.local/`.',
      ],
    ]);
  });
});

describe('settings', () => {
  it('warns about each setting Clara does not know, with the one meant (CLA-39)', () => {
    const config = makeConfig({
      review: { mode: 'human', reviewer: null, mod: 'gates' } as ReturnType<
        typeof makeConfig
      >['review'],
      extra: { stale_after_minute: 5, theme: { accent: 'teal' } },
    });
    const findings = diagnose(input([], { config }));
    expect(
      findings.map((finding) => [finding.code, finding.severity, finding.path, finding.fix]),
    ).toEqual([
      ['unknown_setting', 'warning', 'config.json', undefined],
      ['unknown_setting', 'warning', 'config.json', undefined],
      ['unknown_setting', 'warning', 'config.json', undefined],
    ]);
    expect(findings.map((finding) => [finding.message, finding.hint])).toEqual([
      [
        '`config.json` has a setting this Clara does not know, `review.mod`, and nothing reads it.',
        'Did you mean `review.mode`? Remove it with `clara config review.mod --unset`, or leave it if a newer Clara wrote it.',
      ],
      [
        '`config.json` has a setting this Clara does not know, `stale_after_minute`, and nothing reads it.',
        'Did you mean `stale_after_minutes`? Remove it with `clara config stale_after_minute --unset`, or leave it if a newer Clara wrote it.',
      ],
      [
        '`config.json` has a setting this Clara does not know, `theme`, and nothing reads it.',
        'Remove it with `clara config theme --unset`, or leave it if a newer Clara wrote it.',
      ],
    ]);
    expect(codes(diagnose(input([])))).not.toContain('unknown_setting');
  });

  it('warns about a name in notify.on that no event has, so it would never be sent (D14)', () => {
    const config = makeConfig({
      notify: [
        {
          on: ['blocked', 'in_reveiw', 'run_failed'],
          webhook: 'env:SLACK_WEBHOOK',
          format: 'slack',
        },
      ],
    });
    const findings = diagnose(input([], { config }));
    expect(
      findings.map((finding) => [finding.code, finding.severity, finding.message, finding.hint]),
    ).toEqual([
      [
        'unknown_setting',
        'warning',
        '`notify` target 1 waits for `in_reveiw`, which is no event Clara records, so it is never sent.',
        'Did you mean `in_review`? The names it can wait for are listed in docs/FORMAT.md, under `notify`.',
      ],
    ]);
  });
});

describe('diagnose', () => {
  it('puts errors first and keeps the order of the checks otherwise', () => {
    const tickets = [
      makeTicket({ id: 'GEN-1', rank: 'a0', depends_on: ['GEN-2'] }),
      makeTicket({ id: 'GEN-2', depends_on: ['GEN-1'] }),
    ];
    const findings = diagnose(
      input(tickets, {
        gitignore: null,
        problems: [{ path: 'sprints/S1.md', message: 'Broken.', hint: 'Fix it.' }],
      }),
    );
    expect(findings.map((finding) => [finding.severity, finding.code])).toEqual([
      ['error', 'unreadable_file'],
      ['error', 'dependency_cycle'],
      ['warning', 'rank'],
      ['warning', 'git_setup'],
    ]);
  });
});
