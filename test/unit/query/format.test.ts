import { describe, expect, it } from 'vitest';
import { formatQuery, type Query, type QueryNode } from '../../../library/query/index.js';
import { BOARD, context, matching, parsed, running } from './board.js';

/** Query text and the canonical text it formats to. */
const TABLE: [written: string, canonical: string][] = [
  // The four lines of the brief.
  [
    'status:todo,in_progress assignee:agent:* -label:wontfix points>=3 sprint:active',
    'status:todo,in_progress assignee:agent:* -label:wontfix points>=3 sprint:active',
  ],
  [
    'is:ready   is:blocked   is:stale   is:mine   has:deps   no:assignee',
    'is:ready is:blocked is:stale is:mine has:deps no:assignee',
  ],
  [
    'epic:GEN-4 type:bug priority<=p1 updated<7d due<2026-12-01 text:"login form"',
    'epic:GEN-4 type:bug priority<=p1 updated<7d due<2026-12-01 text:"login form"',
  ],
  [
    '(type:bug or label:urgent) sort:-priority,rank limit:20',
    '(type:bug or label:urgent) sort:-priority,rank limit:20',
  ],
  // Nothing at all.
  ['', ''],
  ['   ', ''],
  // Bare text gets its field.
  ['login "sign in"', 'text:login text:"sign in"'],
  ['a,b', 'text:a,b'],
  ['"a b",c', 'text:"a b",c'],
  ['"or" "AND" "not"', 'text:or text:AND text:not'],
  ['"status:todo"', 'text:status:todo'],
  // Combining.
  ['a or b c', 'text:a or text:b text:c'],
  ['type:bug and status:todo', 'type:bug status:todo'],
  ['NOT (a OR b) AND c', '-(text:a or text:b) text:c'],
  ['--a', 'text:a'],
  ['---a', '-text:a'],
  ['not a not b', '-text:a -text:b'],
  ['-(a b)', '-(text:a text:b)'],
  ['-(a)', '-text:a'],
  ['-(-a)', 'text:a'],
  ['not (not (a or b)) c', '(text:a or text:b) text:c'],
  ['(a)', 'text:a'],
  ['a (b c)', 'text:a text:b text:c'],
  ['a (b or c)', 'text:a (text:b or text:c)'],
  ['a or (b or c)', 'text:a or text:b or text:c'],
  ['(a or b) (c or d)', '(text:a or text:b) (text:c or text:d)'],
  // Parentheses appear where sort: or limit: would otherwise stand beside an "or".
  ['(a or b) sort:rank', '(text:a or text:b) sort:rank'],
  ['limit:3 (a or b)', '(text:a or text:b) limit:3'],
  ['a b sort:rank', 'text:a text:b sort:rank'],
  // Names, spellings and case.
  ['labels=x needs:4 deps:gen-5,#6', 'label:x depends_on:4 depends_on:GEN-5,6'],
  ['STATUS:Todo TYPE=BUG Priority<=P1', 'status:todo type:bug priority<=p1'],
  ['is:READY has:label no:depends_on has:needs', 'is:ready has:labels no:deps has:deps'],
  ['sprint:ACTIVE sprint:None sprint:s2 sprint:3', 'sprint:active sprint:none sprint:S2 sprint:S3'],
  ['epic:NONE parent:#7 id:12,GEN-14', 'epic:none parent:7 id:12,GEN-14'],
  ['points=3.50 points>007', 'points:3.5 points>7'],
  [
    'assignee:@Ada assignee:"none" assignee:none assignee:ME release:"none" release:v1*',
    'assignee:Ada assignee:"none" assignee:none assignee:me release:"none" release:v1*',
  ],
  // Dates and durations.
  [
    'created:2026-11-16 updated>=2026-11-16t09:30z due:Today started<2026-11-16T09:30:15.5+02:00',
    'created:2026-11-16 updated>=2026-11-16T09:30Z due:today started<2026-11-16T09:30:15.5+02:00',
  ],
  ['updated<07d completed>=1w due>36h created<90m', 'updated<7d completed>=1w due>36h created<90m'],
  // Sorting and limits go last, in that order.
  ['limit:5 sort:id', 'sort:id limit:5'],
  ['sort:RANK,-Priority type:bug', 'type:bug sort:rank,-priority'],
  ['SORT=due', 'sort:due'],
  // Quotes stay only where they are needed.
  ['title:"plain"', 'title:plain'],
  ['title:"a*b"', 'title:a*b'],
  ['label:"me"', 'label:me'],
  ['title:(a) text:f(x)', 'title:"(a)" text:"f(x)"'],
  ['title:"say \\"hi\\""', 'title:"say \\"hi\\""'],
  ['title:"5 \\* 3"', 'title:"5 \\* 3"'],
  ['title:"5 * 3"', 'title:"5 * 3"'],
  ['title:back\\slash', 'title:"back\\\\slash"'],
  ['text:it"s', 'text:"it\\"s"'],
  ['title:"a,b"', 'title:"a,b"'],
];

describe('formatQuery', () => {
  it.each(TABLE)('%j becomes %j', (written, canonical) => {
    expect(formatQuery(parsed(written))).toBe(canonical);
  });

  it.each(TABLE)('the canonical text of %j formats to itself', (_written, canonical) => {
    expect(formatQuery(parsed(canonical))).toBe(canonical);
  });

  it.each(TABLE)('the canonical text of %j finds the same tickets', (written, canonical) => {
    const given = context({ isReady: (one) => one.status === 'todo', isStale: () => true });
    expect(matching(canonical, BOARD, given)).toEqual(matching(written, BOARD, given));
    expect(running(canonical, BOARD, given)).toEqual(running(written, BOARD, given));
  });

  it('formats a tree built by hand, whatever its shape', () => {
    const term = (text: string): QueryNode => ({
      kind: 'term',
      field: 'label',
      operator: ':',
      values: [{ kind: 'pattern', text, parts: [text] }],
      position: 0,
      length: 0,
    });
    const group = (kind: 'and' | 'or', ...children: QueryNode[]): QueryNode => ({
      kind,
      children,
      position: 0,
      length: 0,
    });
    const not = (child: QueryNode): QueryNode => ({ kind: 'not', child, position: 0, length: 0 });
    const query = (filter: QueryNode, more: Partial<Query> = {}): Query => ({
      source: '',
      filter,
      sort: [],
      ...more,
    });

    expect(formatQuery(query(group('or', group('and', term('a'), term('b')), term('c'))))).toBe(
      'label:a label:b or label:c',
    );
    expect(formatQuery(query(group('and', group('or', term('a'), term('b')), term('c'))))).toBe(
      '(label:a or label:b) label:c',
    );
    expect(formatQuery(query(not(not(group('or', term('a'), not(term('b')))))))).toBe(
      '--(label:a or -label:b)',
    );
    expect(formatQuery(query(not(group('and', term('a'), group('and', term('b'))))))).toBe(
      '-(label:a label:b)',
    );
    expect(formatQuery(query(group('or', term('a'), term('b')), { limit: 1 }))).toBe(
      '(label:a or label:b) limit:1',
    );
    expect(
      formatQuery(query(term('x y'), { sort: [{ key: 'due', descending: true }], limit: 2 })),
    ).toBe('label:"x y" sort:-due limit:2');
  });

  it('gives two spellings of one query the same text', () => {
    const one = formatQuery(parsed('labels=urgent AND NOT status:Done SORT:-Priority'));
    const two = formatQuery(parsed('label:urgent -status:done sort:-priority'));
    expect(one).toBe(two);
  });
});
