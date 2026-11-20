import { describe, expect, it } from 'vitest';
import {
  CSV_COLUMNS,
  csvCell,
  markdownCell,
  ticketsCsv,
  ticketsJson,
  ticketsMarkdown,
} from '../../../library/export/tickets.js';
import type { Ticket } from '../../../library/model/types.js';

function ticket(fields: Partial<Ticket> & Pick<Ticket, 'id' | 'title'>): Ticket {
  return {
    type: 'task',
    status: 'todo',
    priority: 'p2',
    labels: [],
    depends_on: [],
    links: [],
    rank: 'a0',
    created: '2026-11-20T09:00:00Z',
    updated: '2026-11-21T10:30:00Z',
    body: '',
    ...fields,
  } as Ticket;
}

const FULL = ticket({
  id: 'APP-7',
  title: 'Send sign-in links',
  status: 'in_progress',
  type: 'story',
  priority: 'p1',
  assignee: 'ada',
  points: 3,
  labels: ['auth', 'email'],
  sprint: 'S1',
  epic: 'APP-1',
  due: '2026-11-30',
});

describe('tickets as CSV', () => {
  it('has a header row, then each ticket in the fixed columns, with CRLF line ends', () => {
    const csv = ticketsCsv([FULL, ticket({ id: 'APP-8', title: 'Bare' })]);
    expect(csv).toBe(
      [
        'id,title,status,type,priority,assignee,points,labels,sprint,epic,due,created,updated',
        'APP-7,Send sign-in links,in_progress,story,p1,ada,3,auth;email,S1,APP-1,2026-11-30,2026-11-20T09:00:00Z,2026-11-21T10:30:00Z',
        'APP-8,Bare,todo,task,p2,,,,,,,2026-11-20T09:00:00Z,2026-11-21T10:30:00Z',
        '',
      ].join('\r\n'),
    );
    expect(CSV_COLUMNS).toHaveLength(13);
  });

  it('quotes a cell with a comma, a quote or a line break, doubling its quotes (RFC 4180)', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('one, two')).toBe('"one, two"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell('')).toBe('');
  });

  it('writes a cell a spreadsheet would run as a formula after a quote mark', () => {
    for (const start of ['=', '+', '-', '@', '\t', '\r']) {
      expect(csvCell(`${start}1+1`).replace(/^"/, ''), JSON.stringify(start)).toMatch(/^'/);
    }
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(csvCell('a=b')).toBe('a=b');
    const row = ticketsCsv([ticket({ id: 'APP-9', title: '@SUM(A1)', labels: ['-x'] })]);
    expect(row.split('\r\n')[1]).toMatch(/^APP-9,'@SUM\(A1\),.*,'-x,/);
  });
});

describe('tickets as Markdown', () => {
  it('has a section per status in the board order, leaving out empty ones', () => {
    const md = ticketsMarkdown({
      name: 'Ledger',
      at: '2026-11-24T12:00:00Z',
      tickets: [
        ticket({ id: 'APP-2', title: 'Done thing', status: 'done' }),
        FULL,
        ticket({ id: 'APP-3', title: 'Waiting', status: 'backlog' }),
      ],
    });
    expect(md).toBe(
      [
        '# Ledger: tickets',
        '',
        '3 tickets, as the board stood at 2026-11-24T12:00:00Z.',
        '',
        '## Backlog (1)',
        '',
        '| Id | Title | Type | Priority | Assignee | Points | Labels |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        '| APP-3 | Waiting | task | p2 |  |  |  |',
        '',
        '## In progress (1)',
        '',
        '| Id | Title | Type | Priority | Assignee | Points | Labels |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        '| APP-7 | Send sign-in links | story | p1 | ada | 3 | auth, email |',
        '',
        '## Done (1)',
        '',
        '| Id | Title | Type | Priority | Assignee | Points | Labels |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        '| APP-2 | Done thing | task | p2 |  |  |  |',
        '',
      ].join('\n'),
    );
  });

  it('says so when no ticket matched', () => {
    expect(ticketsMarkdown({ name: 'Ledger', at: 'now', tickets: [] })).toBe(
      '# Ledger: tickets\n\n0 tickets, as the board stood at now.\n',
    );
  });

  it('makes ticket text inert: no markup, no HTML, no broken table, no mention', () => {
    expect(markdownCell('a | b')).toBe('a \\| b');
    expect(markdownCell('*bold* _it_ `code` [link](http://x) ~s~')).toBe(
      '\\*bold\\* \\_it\\_ \\`code\\` \\[link\\](http://x) \\~s\\~',
    );
    expect(markdownCell('<script>alert(1)</script>')).toBe('\\<script\\>alert(1)\\</script\\>');
    expect(markdownCell('&lt; and &')).toBe('&amp;lt; and &amp;');
    expect(markdownCell('two\nlines here')).toBe('two lines here');
    expect(markdownCell('ask @ada, mail ada@example.com')).toBe('ask @​ada, mail ada@example.com');
    const md = ticketsMarkdown({
      name: 'B|oard',
      at: 'now',
      tickets: [ticket({ id: 'APP-1', title: 'x | y\n| z', assignee: '@ada' })],
    });
    const row = md.split('\n').find((line) => line.startsWith('| APP-1'));
    expect(row?.split(/(?<!\\)\|/)).toHaveLength(9);
  });
});

describe('tickets as JSON', () => {
  it('is the array of tickets with every field, ending in a line break', () => {
    const json = ticketsJson([FULL]);
    expect(json.endsWith('\n')).toBe(true);
    expect(JSON.parse(json)).toEqual([FULL]);
  });
});
