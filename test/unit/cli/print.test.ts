import { describe, expect, it } from 'vitest';
import { paint, plain, width } from '../../../cli/colour.js';
import {
  colourPriority,
  colourStatus,
  eventTable,
  eventText,
  firstLine,
  heading,
  indent,
  type Printer,
  plural,
  statusWord,
  table,
  ticketLine,
  ticketTable,
  when,
} from '../../../cli/print.js';
import { EVENT_KINDS, type Event } from '../../../library/model/types.js';
import { fc } from '../../helpers/property.js';

const ESC = '\u001b';
const on = paint(true);
const off = paint(false);

/** Well-formed text with no escape character, so no colour code can appear by accident. */
const text = (maxLength = 20) =>
  fc.string({ unit: 'grapheme', maxLength }).filter((s) => !s.includes(ESC));

function event(kind: string, data?: Record<string, unknown>, extra: Partial<Event> = {}): Event {
  return {
    v: 1,
    id: '01JD0000000000000000000000',
    ts: '2026-11-17T09:31:00Z',
    actor: 'ada',
    kind,
    ...(data === undefined ? {} : { data }),
    ...extra,
  };
}

describe('statusWord, colourStatus and colourPriority', () => {
  it('writes a status as words', () => {
    expect(statusWord('in_progress')).toBe('in progress');
    expect(statusWord('in_review')).toBe('in review');
    expect(statusWord('todo')).toBe('todo');
    expect(statusWord('someday')).toBe('someday');
  });

  it('colours each status its own way, and leaves todo and unknown ones plain', () => {
    expect(colourStatus(on, 'backlog')).toBe(on.dim('backlog'));
    expect(colourStatus(on, 'in_progress')).toBe(on.cyan('in progress'));
    expect(colourStatus(on, 'blocked')).toBe(on.red('blocked'));
    expect(colourStatus(on, 'in_review')).toBe(on.magenta('in review'));
    expect(colourStatus(on, 'done')).toBe(on.green('done'));
    expect(colourStatus(on, 'todo')).toBe('todo');
    expect(colourStatus(on, 'someday')).toBe('someday');
    expect(colourStatus(off, 'in_progress')).toBe('in progress');
  });

  it('makes p0 loud, p1 yellow and p3 dim', () => {
    expect(colourPriority(on, 'p0')).toBe(on.red(on.bold('p0')));
    expect(colourPriority(on, 'p1')).toBe(on.yellow('p1'));
    expect(colourPriority(on, 'p2')).toBe('p2');
    expect(colourPriority(on, 'p3')).toBe(on.dim('p3'));
    expect(colourPriority(off, 'p0')).toBe('p0');
  });
});

describe('table', () => {
  it('gives no lines for no rows', () => {
    expect(table([], 80, 0)).toEqual([]);
  });

  it('lines up columns two spaces apart, without padding the last cell of a row', () => {
    expect(
      table(
        [
          ['a', 'bb', 'c'],
          ['aaa', 'b'],
        ],
        100,
        2,
      ),
    ).toEqual(['a    bb  c', 'aaa  b']);
  });

  it('drops the spaces at the end of a line', () => {
    expect(
      table(
        [
          ['a', ''],
          ['bbb', 'x'],
        ],
        100,
        1,
      ),
    ).toEqual(['a', 'bbb  x']);
  });

  it('cuts only the flexible column to fit, even when it is not the last', () => {
    // The doc says the last column takes what is left; it is the `flexible` one that does.
    expect(table([['id', 'a long title here', 'who']], 22, 1)).toEqual(['id  a long title…  who']);
    expect(table([['id', 'short', 'who']], 22, 1)).toEqual(['id  short  who']);
  });

  it('keeps at least twelve columns for the flexible column, even past the width', () => {
    const [line] = table([['identifier', 'a long title here', 'who']], 10, 1);
    expect(line).toBe('identifier  a long titl…  who');
    expect(width(line ?? '')).toBeGreaterThan(10);
  });

  it('measures coloured and wide cells as they show', () => {
    const lines = table(
      [
        [on.red('a'), '日本', 'x'],
        ['bbb', 'c', 'y'],
      ],
      100,
      2,
    );
    expect(lines.map(plain)).toEqual(['a    日本  x', 'bbb  c     y']);
    expect(lines[0]?.startsWith(on.red('a'))).toBe(true);
  });

  it('fits every line in the width whenever there is room for twelve flexible columns', () => {
    const rows = fc.integer({ min: 1, max: 5 }).chain((count) =>
      fc.record({
        rows: fc.array(fc.array(text(), { minLength: 1, maxLength: count }), {
          minLength: 1,
          maxLength: 6,
        }),
        flexible: fc.nat(count - 1),
        spare: fc.nat(30),
      }),
    );
    fc.assert(
      fc.property(rows, ({ rows: cells, flexible, spare }) => {
        const count = Math.max(...cells.map((row) => row.length));
        const widths = Array.from({ length: count }, (_, index) =>
          Math.max(...cells.map((row) => width(row[index] ?? ''))),
        );
        const fixed = widths.reduce((sum, w, index) => (index === flexible ? sum : sum + w), 0);
        const columns = fixed + 2 * (count - 1) + 12 + spare;
        const lines = table(cells, columns, flexible);
        expect(lines).toHaveLength(cells.length);
        for (const line of lines) expect(width(line)).toBeLessThanOrEqual(columns);
      }),
    );
  });
});

describe('ticketTable and ticketLine', () => {
  const tickets = [
    {
      id: 'GEN-1',
      title: 'Send sign-in links',
      status: 'in_progress',
      priority: 'p1',
      type: 'task',
      assignee: 'agent:claude',
    },
    {
      id: 'GEN-12',
      title: 'Login fails on Safari',
      status: 'todo',
      priority: 'p0',
      type: 'bug',
    },
  ] as const;

  it('shows id, status, priority, title with its type, and who holds it, marking you', () => {
    const pr: Printer = { paint: off, columns: 100, actor: 'agent:claude' };
    expect(ticketTable(pr, tickets)).toEqual([
      'GEN-1   in progress  p1  Send sign-in links          agent:claude (you)',
      'GEN-12  todo         p0  bug: Login fails on Safari',
    ]);
  });

  it('names the holder without marking them when they are someone else', () => {
    const pr: Printer = { paint: off, columns: 100, actor: 'ada' };
    expect(ticketTable(pr, tickets)[0]?.endsWith('Send sign-in links          agent:claude')).toBe(
      true,
    );
  });

  it('cuts the title to fit a narrow terminal', () => {
    const pr: Printer = { paint: off, columns: 40 };
    expect(ticketTable(pr, tickets)).toEqual([
      'GEN-1   in progress  p1  Send sign-i…  agent:claude',
      'GEN-12  todo         p0  bug: Login …',
    ]);
  });

  it('reads the same with colour on once the codes are removed', () => {
    const plainLines = ticketTable({ paint: off, columns: 60, actor: 'agent:claude' }, tickets);
    const coloured = ticketTable({ paint: on, columns: 60, actor: 'agent:claude' }, tickets);
    expect(coloured.map(plain)).toEqual(plainLines);
    expect(coloured[0]).toContain(on.bold('agent:claude (you)'));
  });

  it('writes one ticket on a line with its status and holder', () => {
    const pr: Printer = { paint: off, columns: 100 };
    expect(ticketLine(pr, tickets[0])).toBe('GEN-1 Send sign-in links (in progress, agent:claude)');
    expect(ticketLine(pr, tickets[1])).toBe('GEN-12 Login fails on Safari (todo)');
    expect(plain(ticketLine({ ...pr, paint: on }, tickets[0]))).toBe(ticketLine(pr, tickets[0]));
  });
});

describe('plural', () => {
  it('uses the single word only for exactly one', () => {
    expect(plural(1, 'ticket')).toBe('1 ticket');
    expect(plural(0, 'ticket')).toBe('0 tickets');
    expect(plural(2, 'ticket')).toBe('2 tickets');
    expect(plural(-1, 'ticket')).toBe('-1 tickets');
    expect(plural(1.5, 'point')).toBe('1.5 points');
  });

  it('takes the plural form when adding s is wrong', () => {
    expect(plural(1, 'story', 'stories')).toBe('1 story');
    expect(plural(3, 'story', 'stories')).toBe('3 stories');
  });
});

describe('when', () => {
  it('writes a UTC moment as date and minutes', () => {
    expect(when('2026-11-17T09:31:00Z')).toBe('2026-11-17 09:31');
    expect(when('2026-11-17T09:31:59.999Z')).toBe('2026-11-17 09:31');
  });

  it('gives nothing for no moment', () => {
    expect(when(undefined)).toBe('');
  });

  it('agrees with the UTC clock for any moment Clara writes', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('1970-01-01'), max: new Date('9999-12-31'), noInvalidDate: true }),
        (date) => {
          const two = (n: number) => String(n).padStart(2, '0');
          const expected = `${String(date.getUTCFullYear()).padStart(4, '0')}-${two(
            date.getUTCMonth() + 1,
          )}-${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
          expect(when(`${date.toISOString().slice(0, 19)}Z`)).toBe(expected);
        },
      ),
    );
  });

  it('shows a moment written with an offset in UTC', () => {
    expect(when('2026-11-17T09:31:00+02:00')).toBe('2026-11-17 07:31');
  });
});

describe('firstLine', () => {
  it('keeps the first line only', () => {
    expect(firstLine('one\ntwo\nthree', 70)).toBe('one');
    expect(firstLine('', 70)).toBe('');
    expect(firstLine('\nsecond', 70)).toBe('');
  });

  it('cuts a long line to the width, with an ellipsis', () => {
    expect(firstLine('x'.repeat(80), 70)).toBe(`${'x'.repeat(69)}…`);
    expect(firstLine('日本語テキスト\nmore', 6)).toBe('日本…');
  });

  it('takes the first line of text with Windows line endings without its \\r', () => {
    expect(firstLine('first\r\nsecond', 70)).toBe('first');
  });

  it('is always one line no wider than asked', () => {
    fc.assert(
      fc.property(text(40), fc.nat(50), (s, max) => {
        const line = firstLine(s, max);
        expect(line).not.toMatch(/[\r\n]/);
        expect(width(line)).toBeLessThanOrEqual(max);
      }),
    );
  });
});

describe('indent', () => {
  it('indents every line but leaves empty lines empty', () => {
    expect(indent('a\n\nb')).toEqual(['  a', '', '  b']);
    expect(indent('x', '> ')).toEqual(['> x']);
    expect(indent('')).toEqual(['']);
  });

  it('gives one line per line of text', () => {
    fc.assert(
      fc.property(text(40), (s) => {
        const lines = indent(s, '    ');
        expect(lines).toHaveLength(s.split('\n').length);
        expect(lines.map((line) => line.replace(/^ {4}/, '')).join('\n')).toBe(s);
      }),
    );
  });
});

describe('heading', () => {
  it('writes a heading, with a count when there is one', () => {
    expect(heading(off, 'Ready')).toBe('Ready');
    expect(heading(off, 'Ready', 3)).toBe('Ready (3)');
    expect(heading(off, 'Ready', 0)).toBe('Ready (0)');
    expect(heading(on, 'Ready', 3)).toBe(`${on.bold('Ready')} ${on.dim('(3)')}`);
  });
});

describe('eventText', () => {
  it.each([
    ['created', { title: 'Send sign-in links' }, 'created: "Send sign-in links"'],
    ['created', undefined, 'created'],
    ['moved', { from: 'todo', to: 'in_review' }, 'moved to in review'],
    ['moved', { to: 'done' }, 'moved to done'],
    [
      'moved',
      {
        from: 'in_progress',
        to: 'done',
        via: 'merge',
        commit: 'a'.repeat(40),
        merge: 'b'.repeat(40),
      },
      'moved to done by a merge in bbbbbbb',
    ],
    [
      'moved',
      { to: 'done', via: 'merge', commit: 'c'.repeat(40) },
      'moved to done by a merge in ccccccc',
    ],
    [
      'synced',
      { commits: [{ sha: 'a' }, { sha: 'b' }], branches: ['app-1-login'], landed: [] },
      'linked 2 commits and branch app-1-login',
    ],
    ['synced', { commits: [{ sha: 'a' }], branches: [], landed: [] }, 'linked 1 commit'],
    [
      'synced',
      { commits: [], branches: ['a-1', 'app-1'], landed: [] },
      'linked branches a-1, app-1',
    ],
    ['synced', { commits: [], branches: [], landed: ['a'] }, 'saw a closing commit land'],
    ['synced', {}, 'synced'],
    ['commented', { text: 'Looks good\nMore detail' }, 'commented: "Looks good"'],
    ['blocked', { reason: 'r', question: 'How long?' }, 'blocked: "How long?"'],
    ['blocked', { reason: 'Waiting on design' }, 'blocked: "Waiting on design"'],
    ['blocked', {}, 'blocked'],
    ['answered', { answer: '24 hours' }, 'answered: "24 hours"'],
    ['completed', { summary: 'Done and tested' }, 'completed: "Done and tested"'],
    ['completed', { summary: 42 }, 'completed'],
    ['checkpointed', { handoff: 'x' }, 'saved a checkpoint'],
    ['renumbered', { old_id: 'GEN-2', title: 'Email links' }, 'renumbered from GEN-2'],
    ['renumbered', { old_id: 7 }, 'renumbered'],
    ['assigned', { assignee: 'agent:claude' }, 'assigned to agent:claude'],
    ['assigned', { assignee: null, was: 'ada' }, 'unassigned'],
    ['changes_requested', { note: 'Add a test' }, 'requested changes: "Add a test"'],
    ['changes_requested', {}, 'requested changes'],
    ['sprint_created', { sprint: 'S3', name: 'Login' }, 'created sprint S3'],
    ['sprint_updated', { sprint: 'S3' }, 'updated sprint S3'],
    ['sprint_started', { sprint: 'S3' }, 'started sprint S3'],
    ['sprint_closed', { sprint: 'S3' }, 'closed sprint S3'],
    ['sprint_closed', {}, 'closed sprint'],
    ['release_created', { release: 'v0.3.0' }, 'created release v0.3.0'],
    ['release_shipped', { release: 'v0.3.0' }, 'shipped release v0.3.0'],
    ['view_saved', { view: 'mine' }, 'saved view mine'],
    ['view_deleted', { view: 'mine' }, 'deleted view mine'],
    [
      'knowledge_proposed',
      { kind: 'playbook', name: 'run-migrations', title: 'Run migrations' },
      'proposed a playbook: "Run migrations"',
    ],
    [
      'knowledge_accepted',
      { kind: 'decision', title: 'Tokens are hashed' },
      'accepted the decision: "Tokens are hashed"',
    ],
    [
      'knowledge_rejected',
      { kind: 'playbook', title: 'Run migrations', reason: 'Already in the README' },
      'rejected the draft playbook: "Run migrations"',
    ],
    ['knowledge_proposed', { kind: 'spell' }, 'proposed a note'],
    [
      'plan_applied',
      { plan: 'P', created: ['GEN-4', 'GEN-5'], changed: ['GEN-1'], archived: ['GEN-3'] },
      'applied a plan: 2 new tickets, 1 changed, 1 archived',
    ],
    [
      'plan_applied',
      { created: ['GEN-4'], changed: [], archived: 'x' },
      'applied a plan: 1 new ticket',
    ],
    ['plan_applied', undefined, 'applied a plan'],
    [
      'plan_applied',
      { created: ['GEN-4'], said: 'Yes, apply it.\nAll of it.' },
      'applied a plan: 1 new ticket, as asked: "Yes, apply it."',
    ],
    ['claimed', undefined, 'claimed'],
    ['board_created', undefined, 'board created'],
    ['config_changed', { key: 'x' }, 'config changed'],
    ['run_finished', undefined, 'run finished'],
    ['run_finished', { outcome: 'review' }, 'run ended: review'],
    ['run_finished', { agent: 'agent:codex', outcome: 'limit' }, 'run of agent:codex ended: limit'],
    ['run_started', { agent: 'agent:claude' }, 'started a run of agent:claude'],
    ['run_started', { agent: 'agent:claude', resumes: true }, 'resumed a run of agent:claude'],
    ['run_started', undefined, 'started a run'],
    ['some_future_kind', undefined, 'some future kind'],
  ])('says %s with %j as %j', (kind, data, expected) => {
    expect(eventText(event(kind, data as Record<string, unknown> | undefined))).toBe(expected);
  });

  it('quotes at most 70 columns of text', () => {
    expect(eventText(event('commented', { text: 'y'.repeat(100) }))).toBe(
      `commented: "${'y'.repeat(69)}…"`,
    );
  });

  it('says something for every kind of event, in words without underscores', () => {
    for (const kind of EVENT_KINDS) {
      // Every moved event carries the status it moved to.
      const said = eventText(event(kind, kind === 'moved' ? { to: 'done' } : undefined));
      expect(said).toMatch(/^[a-z]+( [a-z]+)*$/);
    }
  });

  it('quotes one line of at most 70 columns, whatever the text', () => {
    const quoting = fc.constantFrom(
      ['created', 'title'],
      ['commented', 'text'],
      ['blocked', 'question'],
      ['blocked', 'reason'],
      ['answered', 'answer'],
      ['completed', 'summary'],
      ['changes_requested', 'note'],
    );
    fc.assert(
      fc.property(quoting, text(120), ([kind, key], value) => {
        const said = eventText(event(kind as string, { [key as string]: value }));
        expect(said).not.toContain('\n');
        const quote = /^[a-z ]+: "(.*)"$/s.exec(said);
        if (value === '') expect(quote).toBeNull();
        else expect(width(quote?.[1] ?? 'x'.repeat(71))).toBeLessThanOrEqual(70);
      }),
    );
  });

  it('never throws, whatever the data holds', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constantFrom(...EVENT_KINDS), fc.string({ maxLength: 12 })),
        fc.option(fc.object(), { nil: undefined }),
        (kind, data) => {
          expect(typeof eventText(event(kind, data))).toBe('string');
        },
      ),
    );
  });
});

describe('eventTable', () => {
  it('shows time, who, ticket and what, one line per event', () => {
    const pr: Printer = { paint: off, columns: 100 };
    expect(
      eventTable(pr, [
        event('claimed', undefined, { ticket: 'GEN-12' }),
        event(
          'sprint_started',
          { sprint: 'S3' },
          { actor: 'agent:claude', ts: '2026-11-17T10:02:00Z' },
        ),
      ]),
    ).toEqual([
      '2026-11-17 09:31  ada           GEN-12  claimed',
      '2026-11-17 10:02  agent:claude          started sprint S3',
    ]);
  });

  it('cuts what happened to fit the width', () => {
    const pr: Printer = { paint: off, columns: 50 };
    const [line] = eventTable(pr, [
      event('commented', { text: 'z'.repeat(60) }, { ticket: 'GEN-1' }),
    ]);
    expect(line).toBe(`2026-11-17 09:31  ada  GEN-1  commented: "${'z'.repeat(7)}…`);
    expect(width(line ?? '')).toBe(50);
  });
});
