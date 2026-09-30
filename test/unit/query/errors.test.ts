import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import { mustParseQuery, parseQuery } from '../../../library/query/index.js';
import { parsed, refused } from './board.js';

/** Bad query text, where the error points, what it suggests, and a part of what it says. */
type Row = [
  text: string,
  position: number,
  length: number,
  suggestion: string | undefined,
  says: string,
];

const NONE = undefined;

const UNKNOWN_FIELD: Row[] = [
  ['stauts:todo', 0, 6, 'status', 'Unknown field "stauts". The fields are: status, type,'],
  ['Stauts:todo', 0, 6, 'status', 'Unknown field "Stauts"'],
  ['type:bug stauts:todo', 9, 6, 'status', 'Unknown field "stauts"'],
  ['lable:x', 0, 5, 'label', 'Unknown field "lable"'],
  ['a:b', 0, 1, 'assignee', 'Unknown field "a"'],
  ['x:', 0, 1, NONE, 'Unknown field "x"'],
  ['_x:1', 0, 2, NONE, 'Unknown field "_x"'],
  ['foo!=x', 0, 3, NONE, 'Unknown field "foo"'],
  ['http://x', 0, 4, NONE, 'To search for the text itself, put it in quotes.'],
];

const UNKNOWN_VALUE: Row[] = [
  ['status:tod', 7, 3, 'todo', '"tod" is not a status. Use one of: backlog, todo,'],
  ['status:todo,done,nope', 17, 4, NONE, '"nope" is not a status'],
  ['status:in-progress', 7, 11, 'in_progress', '"in-progress" is not a status'],
  ['status:"in progress"', 7, 13, 'in_progress', '"in progress" is not a status'],
  ['type:docs or type:chore', 5, 4, NONE, '"docs" is not a type. Use one of: epic, story,'],
  ['type:feature', 5, 7, NONE, '"feature" is not a type'],
  ['type:bug(status:todo)', 5, 16, 'bug', '"bug(status:todo)" is not a type'],
  ['priority:1', 9, 1, 'p1', '"1" is not a priority. Use one of: p0, p1, p2, p3.'],
  ['priority<p4', 9, 2, 'p0', '"p4" is not a priority'],
  ['is:redy', 3, 4, 'ready', '"redy" is not a word "is:" knows. Use one of: ready, blocked,'],
  ['is:blokced', 3, 7, 'blocked', '"blokced" is not a word "is:" knows'],
  ['is:mine,yours', 8, 5, NONE, '"yours" is not a word "is:" knows'],
  ['has:asignee', 4, 7, 'assignee', '"asignee" is not a word "has:" knows. Use one of: assignee,'],
  ['has:dependencies', 4, 12, NONE, '"dependencies" is not a word "has:" knows'],
  ['no:asignee', 3, 7, 'assignee', '"asignee" is not a word "no:" knows'],
  ['no:nothing', 3, 7, NONE, '"nothing" is not a word "no:" knows'],
  [
    'sort:priorty',
    5,
    7,
    'priority',
    'Cannot sort by "priorty". The sort keys are: priority, rank,',
  ],
  ['sort:-rnk', 5, 4, '-rank', 'Cannot sort by "-rnk"'],
  ['sort:rank,priorty', 10, 7, 'priority', 'Cannot sort by "priorty"'],
  ['sort:+rank', 5, 5, 'rank', 'Cannot sort by "+rank"'],
  ['sort:--rank', 5, 6, '-rank', 'Cannot sort by "--rank"'],
  ['sort:-', 5, 1, NONE, 'Cannot sort by "-"'],
];

const EMPTY_VALUE: Row[] = [
  ['status:', 0, 7, NONE, '"status:" needs a value, as in status:todo,in_progress.'],
  ['status:,', 0, 8, NONE, '"status:" needs a value'],
  ['labels:', 0, 7, NONE, '"labels:" needs a value, as in label:area-*.'],
  ['points>=', 0, 8, NONE, '"points>=" needs a value, as in points>=3.'],
  ['type:bug sort:', 9, 5, NONE, '"sort:" needs a value, as in sort:-priority,rank.'],
  ['limit:', 0, 6, NONE, '"limit:" needs a value, as in limit:20.'],
  ['is:', 0, 3, NONE, '"is:" needs a value, as in is:ready.'],
  ['no:', 0, 3, NONE, '"no:" needs a value, as in no:assignee.'],
  ['label:""', 0, 8, NONE, '"label:" needs a value'],
  ['""', 0, 2, NONE, 'There is no text to search for here. Put some text in, or remove it.'],
  [',', 0, 1, NONE, 'There is no text to search for here.'],
  ['status:todo,,done', 0, 17, 'status:todo,done', 'one of them is empty here'],
  ['sort:rank,', 0, 10, 'sort:rank', 'A comma separates alternatives'],
  ['sort:,rank', 0, 10, 'sort:rank', 'A comma separates alternatives'],
  ['x a,', 2, 2, 'a', 'A comma separates alternatives'],
];

const OPERATOR: Row[] = [
  ['status>todo', 0, 11, 'status:todo', 'status cannot be compared with ">". Write it with ":"'],
  ['status<=todo', 0, 12, 'status:todo', 'status cannot be compared with "<="'],
  ['type>bug', 0, 8, 'type:bug', 'type cannot be compared with ">"'],
  ['label>=x', 0, 8, 'label:x', 'label cannot be compared with ">="'],
  ['labels<x', 0, 8, 'label:x', 'label cannot be compared with "<"'],
  ['assignee>x', 0, 10, 'assignee:x', 'assignee cannot be compared with ">"'],
  ['text<a', 0, 6, 'text:a', 'text cannot be compared with "<"'],
  ['is>ready', 0, 8, 'is:ready', 'is cannot be compared with ">"'],
  ['sort<rank', 0, 9, 'sort:rank', 'sort cannot be compared with "<"'],
  ['limit>=3', 0, 8, 'limit:3', 'limit cannot be compared with ">="'],
  ['status!=done', 0, 12, '-status:done', 'There is no "!=". To leave tickets out, put "-" in'],
  ['x labels!=a,b', 2, 11, '-label:a,b', 'as in -label:area-*.'],
  ['status!=', 0, 8, NONE, 'There is no "!="'],
  ['points>=1,2', 8, 3, NONE, '">=" compares with one value, and this is a list.'],
  ['priority<p0,p1', 9, 5, NONE, '"<" compares with one value'],
  ['updated<7d,8d', 8, 5, NONE, '"<" compares with one value'],
];

const NUMBER: Row[] = [
  ['points>=abc', 8, 3, NONE, '"abc" is not a number. Write a plain number, as in points>=3.'],
  ['points>-3', 7, 2, NONE, '"-3" is not a number'],
  ['points:1e3', 7, 3, NONE, '"1e3" is not a number'],
  ['points:.5', 7, 2, NONE, '".5" is not a number'],
  ['points:1.', 7, 2, NONE, '"1." is not a number'],
  ['points:1234567890', 7, 10, NONE, '"1234567890" is not a number'],
];

const DATE: Row[] = [
  ['updated<7x', 8, 2, NONE, '"7x" is not a date or a duration. Write a date (2026-12-01),'],
  ['updated<7D', 8, 2, '7d', '"7D" is not a date or a duration'],
  // No suggestion: "1M" is likely meant as a month, and "1m" is a minute.
  ['updated<1M', 8, 2, NONE, '7d (m for minutes, h for hours, d for days, w for weeks).'],
  ['updated<1y', 8, 2, NONE, '"1y" is not a date or a duration'],
  ['updated<7 d', 8, 1, NONE, '"7" is not a date or a duration'],
  ['updated<1234567d', 8, 8, NONE, '"1234567d" is not a date or a duration'],
  ['due<tody', 4, 4, 'today', '"tody" is not a date or a duration'],
  ['due:tomorrow', 4, 8, NONE, '"tomorrow" is not a date or a duration'],
  ['due<2026-02-30', 4, 10, NONE, '"2026-02-30" is not a date or a duration'],
  ['due<2026-2-3', 4, 8, NONE, '"2026-2-3" is not a date or a duration'],
  ['updated<2026-13-01', 8, 10, NONE, '"2026-13-01" is not a date or a duration'],
  ['updated<2026-11-16T25:00', 8, 16, NONE, '"2026-11-16T25:00" is not a date or a duration'],
  ['updated<2026-02-30T10:00', 8, 16, NONE, '"2026-02-30T10:00" is not a date or a duration'],
  ['due<2026-11-16T09:00:60', 4, 19, NONE, '"2026-11-16T09:00:60" is not a date or a duration'],
  ['updated:7d', 0, 10, 'updated<7d', 'A duration needs "<" or ">" in front of it: updated<7d is'],
  ['created=1h', 0, 10, 'created<1h', 'created<7d is within the last 7 days'],
  ['due:7d', 0, 6, 'due<7d', 'due<7d is due within 7 days, and due>7d is due later than that.'],
  ['updated:7d,today', 0, 16, NONE, 'A duration needs "<" or ">" in front of it'],
];

const REFERENCE: Row[] = [
  ['id:abc', 3, 3, NONE, '"abc" is not a ticket id. Write a number such as 12 or a full id'],
  ['id:0', 3, 1, NONE, '"0" is not a ticket id'],
  ['id:GEN-0', 3, 5, NONE, '"GEN-0" is not a ticket id'],
  ['id:none', 3, 4, NONE, '"none" is not a ticket id. Write a number such as 12 or a full id'],
  ['epic:none parent:x', 17, 1, NONE, 'a full id such as GEN-12, or none.'],
  ['epic:GEN', 5, 3, NONE, '"GEN" is not a ticket id'],
  ['parent:1234567890', 7, 10, NONE, '"1234567890" is not a ticket id'],
  ['sprint:next', 7, 4, NONE, '"next" is not a sprint. Write active, none, or a sprint id'],
  ['sprint:S0', 7, 2, NONE, '"S0" is not a sprint'],
];

const PARENTHESES: Row[] = [
  ['(a or b', 0, 7, '(a or b)', 'This "(" is never closed. Add a ")" where the group ends.'],
  ['x (a', 2, 2, '(a)', 'This "(" is never closed.'],
  ['(a (b)', 0, 6, '(a (b))', 'This "(" is never closed.'],
  ['(', 0, 1, NONE, 'This "(" is never closed.'],
  ['a or (', 5, 1, NONE, 'This "(" is never closed.'],
  ['-(', 1, 1, NONE, 'This "(" is never closed.'],
  ['()', 0, 2, NONE, 'These parentheses are empty. Put a term inside them, or remove them.'],
  ['( )', 0, 3, NONE, 'These parentheses are empty.'],
  ['-()', 1, 2, NONE, 'These parentheses are empty.'],
  ['not ()', 4, 2, NONE, 'These parentheses are empty.'],
  ['(()', 1, 2, NONE, 'These parentheses are empty.'],
  ['a )', 2, 1, NONE, 'This ")" has no "(" before it. Remove it, or add the "(".'],
  [')', 0, 1, NONE, 'This ")" has no "(" before it.'],
  ['(a))', 3, 1, NONE, 'This ")" has no "(" before it.'],
  ['a) b', 1, 1, NONE, 'This ")" has no "(" before it.'],
];

const DANGLING: Row[] = [
  ['a or', 2, 2, NONE, 'This "or" has nothing to join. Put a term on both sides of it,'],
  ['or a', 0, 2, NONE, 'This "or" has nothing to join.'],
  ['or', 0, 2, NONE, 'This "or" has nothing to join.'],
  ['a or or b', 2, 2, NONE, 'This "or" has nothing to join.'],
  ['(or a)', 1, 2, NONE, 'This "or" has nothing to join.'],
  ['(a or)', 3, 2, NONE, 'This "or" has nothing to join.'],
  ['(a) or', 4, 2, NONE, 'This "or" has nothing to join.'],
  ['a OR', 2, 2, NONE, 'This "OR" has nothing to join.'],
  ['a and', 2, 3, NONE, 'This "and" has nothing to join.'],
  ['and a', 0, 3, NONE, 'This "and" has nothing to join.'],
  ['and', 0, 3, NONE, 'This "and" has nothing to join.'],
  ['a and and b', 6, 3, NONE, 'This "and" has nothing to join.'],
  ['a and or b', 2, 3, NONE, 'This "and" has nothing to join.'],
  ['(a and)', 3, 3, NONE, 'This "and" has nothing to join.'],
  ['a -', 2, 1, NONE, 'This "-" has nothing to leave out. Put it directly in front of a term'],
  ['a - b', 2, 1, NONE, 'This "-" has nothing to leave out.'],
  ['- -a', 0, 1, NONE, 'This "-" has nothing to leave out.'],
  ['-', 0, 1, NONE, 'This "-" has nothing to leave out.'],
  ['a or -', 5, 1, NONE, 'This "-" has nothing to leave out.'],
  ['(a -)', 3, 1, NONE, 'This "-" has nothing to leave out.'],
  ['not', 0, 3, NONE, 'This "not" has nothing to leave out. Put a term after it, as in not'],
  ['a not or b', 2, 3, NONE, 'This "not" has nothing to leave out.'],
  ['not )', 0, 3, NONE, 'This "not" has nothing to leave out.'],
  ['not or a', 0, 3, NONE, 'This "not" has nothing to leave out.'],
  ['a or NOT', 5, 3, NONE, 'This "NOT" has nothing to leave out. Put a term after it, as in NOT'],
  ['not and a', 0, 3, NONE, 'This "not" has nothing to leave out.'],
];

const QUOTE: Row[] = [
  ['text:"abc', 5, 4, '"abc"', 'This quote is never closed. Add a " where the quoted text ends.'],
  ['a "b', 2, 2, '"b"', 'This quote is never closed.'],
  ['title:"a","b', 10, 2, '"b"', 'This quote is never closed.'],
  ['label:x,"y', 8, 2, '"y"', 'This quote is never closed.'],
  ['"say \\"hi', 0, 9, '"say \\"hi"', 'This quote is never closed.'],
  ['"abc\\', 0, 5, NONE, 'This quote is never closed.'],
  ['"', 0, 1, NONE, 'This quote is never closed.'],
  ['title:"', 6, 1, NONE, 'This quote is never closed.'],
];

const SORT_AND_LIMIT: Row[] = [
  ['sort:rank sort:id', 10, 7, NONE, 'A query can have one sort:, and this is a second one. List'],
  ['sort:rank limit:1 sort:id', 18, 7, NONE, 'A query can have one sort:'],
  ['limit:5 limit:6', 8, 7, NONE, 'A query can have one limit:, and this is a second one. Keep'],
  ['limit:1 sort:id limit:2', 16, 7, NONE, 'A query can have one limit:'],
  ['-sort:rank', 0, 10, 'sort:-rank', 'sort: cannot be left out with "-" or "not". To reverse'],
  ['not sort:-rank,id', 0, 17, 'sort:rank,-id', 'sort: cannot be left out'],
  ['x --sort:rank', 2, 11, 'sort:-rank', 'sort: cannot be left out'],
  ['not limit:5', 0, 11, 'limit:5', 'limit: cannot be left out with "-" or "not". Remove what'],
  ['-limit:5', 0, 8, 'limit:5', 'limit: cannot be left out'],
  ['(a sort:rank)', 3, 9, NONE, 'sort: applies to the whole query, so it cannot stand inside'],
  ['(a or sort:rank)', 6, 9, NONE, 'sort: applies to the whole query'],
  ['-(sort:rank)', 2, 9, NONE, 'sort: applies to the whole query'],
  ['(limit:5)', 1, 7, NONE, 'limit: applies to the whole query, so it cannot stand inside'],
  [
    'a or b sort:rank',
    7,
    9,
    NONE,
    'they cannot stand on one side of an "or". Put the alternatives',
  ],
  ['a or b limit:2', 7, 7, NONE, 'they cannot stand on one side of an "or"'],
  ['sort:rank a or b', 0, 9, NONE, 'they cannot stand on one side of an "or"'],
  ['limit:3 a or b', 0, 7, NONE, 'they cannot stand on one side of an "or"'],
  ['x sort:rank limit:2 or y', 2, 9, NONE, 'they cannot stand on one side of an "or"'],
  ['sort:rank (a or b) or c', 0, 9, NONE, 'they cannot stand on one side of an "or"'],
  ['limit:0', 6, 1, NONE, '"0" is not a limit. Write a whole number above zero, as in limit:20.'],
  ['limit:x', 6, 1, NONE, '"x" is not a limit'],
  ['limit:1,2', 6, 3, NONE, '"1,2" is not a limit'],
  ['limit:007', 6, 3, NONE, '"007" is not a limit'],
  ['limit:-1', 6, 2, NONE, '"-1" is not a limit'],
  ['limit:2.5', 6, 3, NONE, '"2.5" is not a limit'],
  ['limit:1234567890', 6, 10, NONE, '"1234567890" is not a limit'],
];

const GROUPS: [name: string, rows: Row[]][] = [
  ['an unknown field', UNKNOWN_FIELD],
  ['an unknown value, flag or sort key', UNKNOWN_VALUE],
  ['an empty value', EMPTY_VALUE],
  ['an operator the field does not have', OPERATOR],
  ['a bad number', NUMBER],
  ['a bad date or duration', DATE],
  ['a bad ticket or sprint id', REFERENCE],
  ['parentheses that do not pair up', PARENTHESES],
  ['a dangling or, and, - or not', DANGLING],
  ['a quote that is never closed', QUOTE],
  ['a misplaced, repeated or bad sort: or limit:', SORT_AND_LIMIT],
];

const EVERY_ROW = GROUPS.flatMap(([, rows]) => rows);

describe.each(GROUPS)('%s', (_name, rows) => {
  it.each(rows)('%s', (text, position, length, suggestion, says) => {
    const error = refused(text);
    expect(error.message).toContain(says);
    expect({ position: error.position, length: error.length }).toEqual({ position, length });
    expect(error.suggestion).toBe(suggestion);
    expect('suggestion' in error).toBe(suggestion !== undefined);
  });
});

describe('every error', () => {
  it.each(EVERY_ROW)('for %s points inside the text and ends as a sentence', (text) => {
    const { message, position, length } = refused(text);
    expect(position).toBeGreaterThanOrEqual(0);
    expect(length).toBeGreaterThanOrEqual(0);
    expect(position + length).toBeLessThanOrEqual(text.length);
    expect(message.endsWith('.')).toBe(true);
    expect(message).not.toContain('\n');
  });

  const withSuggestion = EVERY_ROW.filter(([, , , suggestion]) => suggestion !== undefined);

  it.each(withSuggestion)('for %s is gone once the suggestion replaces the marked text', (text) => {
    const { position, length, suggestion } = refused(text);
    const fixed = text.slice(0, position) + suggestion + text.slice(position + length);
    expect(() => parsed(fixed)).not.toThrow();
  });
});

describe('parseQuery', () => {
  it('reports the first mistake and stops', () => {
    expect(refused('stauts:todo typ:bug')).toMatchObject({ position: 0, length: 6 });
    expect(refused('type:bug status:tod limit:0')).toMatchObject({ position: 16, length: 3 });
    expect(refused('(a or b sort:x')).toMatchObject({ position: 13, length: 1 });
  });

  it('finds a quote that is never closed before anything else', () => {
    expect(refused('stauts:todo "abc')).toMatchObject({ position: 12, length: 4 });
  });

  it('cuts long text short in a message, and still points at all of it', () => {
    const error = refused(`status:${'y'.repeat(60)}`);
    expect(error.message).toBe(
      `"${'y'.repeat(40)}..." is not a status. Use one of: backlog, todo, in_progress, blocked, in_review, done.`,
    );
    expect(error).toMatchObject({ position: 7, length: 60 });
    const field = refused(`${'f'.repeat(60)}:x`);
    expect(field.message).toContain(`Unknown field "${'f'.repeat(40)}..."`);
    expect(field).toMatchObject({ position: 0, length: 60 });
  });

  it.each([undefined, null, 12, {}, ['a']])(
    'answers %j, which is not text, with an error',
    (input) => {
      expect(parseQuery(input as unknown as string)).toEqual({
        ok: false,
        error: { message: 'A query must be text.', position: 0, length: 0 },
      });
    },
  );

  it('counts positions in UTF-16 units, as string indexes do', () => {
    const text = 'title:"na\u00efve \u{1F600}" stauts:todo';
    const error = refused(text);
    expect(error.position).toBe(text.indexOf('stauts'));
    expect(text.slice(error.position, error.position + error.length)).toBe('stauts');
  });
});

describe('mustParseQuery', () => {
  it('returns the query when the text is valid', () => {
    const text = '(type:bug or label:urgent) sort:-priority,rank limit:20';
    expect(mustParseQuery(text)).toEqual(parsed(text));
    expect(mustParseQuery('')).toEqual({ source: '', filter: null, sort: [] });
  });

  function thrownBy(text: string): ClaraError {
    try {
      mustParseQuery(text);
    } catch (error) {
      if (error instanceof ClaraError) return error;
    }
    throw new Error(`mustParseQuery did not raise a Clara error for "${text}"`);
  }

  it('throws INVALID_QUERY with the column, the message and the fix', () => {
    const error = thrownBy('status:tod');
    expect(error.toJSON()).toEqual({
      code: 'INVALID_QUERY',
      kind: 'usage',
      message:
        'Query error at column 8: "tod" is not a status. Use one of: backlog, todo, in_progress, blocked, in_review, done.',
      hint: 'Replace "tod" with "todo". The query language is described in docs/QUERY.md.',
      details: { query: 'status:tod', position: 7, length: 3, suggestion: 'todo' },
    });
  });

  it('leaves the fix out when the parser has none', () => {
    const error = thrownBy('type:bug or');
    expect(error.toJSON()).toEqual({
      code: 'INVALID_QUERY',
      kind: 'usage',
      message:
        'Query error at column 10: This "or" has nothing to join. Put a term on both sides of it, or remove it.',
      hint: 'The query language is described in docs/QUERY.md.',
      details: { query: 'type:bug or', position: 9, length: 2 },
    });
  });

  it('cuts a long piece of the query short in the hint', () => {
    const tail = 'x'.repeat(50);
    const error = thrownBy(`("${tail}"`);
    expect(error.hint).toBe(
      `Replace "("${'x'.repeat(38)}..." with "("${tail}")". The query language is described in docs/QUERY.md.`,
    );
  });
});
