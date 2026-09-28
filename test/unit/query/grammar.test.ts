import { describe, expect, it } from 'vitest';
import { matchesWhole, matchesWithin } from '../../../library/query/glob.js';
import { MAX_QUERY_DEPTH, MAX_QUERY_LENGTH, parseQuery } from '../../../library/query/index.js';
import { BOARD, context, matching, parsed, running, ticket } from './board.js';

const ALL = [1, 2, 3, 4, 5, 6, 7, 8];

describe('combining terms', () => {
  it.each([
    ['type:bug status:todo', [1]],
    ['type:bug and status:todo', [1]],
    ['type:bug AND status:todo', [1]],
    ['type:bug\n\tstatus:todo', [1]],
    ['type:bug or type:chore', [1, 5, 6, 8]],
    ['type:bug OR type:chore Or type:spike', [1, 5, 6, 7, 8]],
    ['(type:bug)(status:todo)', [1]],
    ['((type:bug))', [1, 5, 8]],
    ['(type:bug or (label:urgent status:done))', [1, 5, 6, 8]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('binds "or" looser than terms that stand side by side', () => {
    // (bug and todo) or chore
    expect(matching('type:bug status:todo or type:chore')).toEqual([1, 6]);
    expect(matching('type:chore or type:bug status:todo')).toEqual([1, 6]);
    expect(matching('type:bug and status:todo or type:chore')).toEqual([1, 6]);
    // bug and (todo or chore)
    expect(matching('type:bug (status:todo or type:chore)')).toEqual([1]);
  });

  it('builds one node for a run of terms and one for a run of alternatives', () => {
    const filter = parsed('a or b c or d').filter;
    expect(filter).toMatchObject({
      kind: 'or',
      children: [{ kind: 'term' }, { kind: 'and', children: [{}, {}] }, { kind: 'term' }],
    });
  });

  it('returns a single term as itself, with no node around it', () => {
    expect(parsed('(type:bug)').filter).toMatchObject({ kind: 'term', field: 'type' });
    expect(parsed('type:bug sort:rank').filter).toMatchObject({ kind: 'term', field: 'type' });
  });

  it('says where each node is in the text', () => {
    expect(parsed('  status:todo ').filter).toMatchObject({ position: 2, length: 11 });
    // The "or" runs from b to c. The "and" runs from a to c, without the last parenthesis.
    expect(parsed('a (b or c)').filter).toMatchObject({
      kind: 'and',
      position: 0,
      length: 9,
      children: [
        { position: 0, length: 1 },
        { kind: 'or', position: 3, length: 6 },
      ],
    });
    expect(parsed('x -(a b)').filter).toMatchObject({
      children: [{}, { kind: 'not', position: 2, length: 6 }],
    });
    expect(parsed('not  a').filter).toMatchObject({ kind: 'not', position: 0, length: 6 });
  });
});

describe('leaving tickets out', () => {
  it.each([
    ['-type:bug', [2, 3, 4, 6, 7]],
    ['not type:bug', [2, 3, 4, 6, 7]],
    ['NOT type:bug', [2, 3, 4, 6, 7]],
    ['-login', [2, 3, 4, 6, 7]],
    ['-"login form"', [2, 3, 4, 6, 7]],
    ['-(type:bug or label:urgent)', [2, 3, 4, 7]],
    ['not (type:bug or label:urgent)', [2, 3, 4, 7]],
    ['-(type:bug status:todo)', [2, 3, 4, 5, 6, 7, 8]],
    ['not (type:bug or type:chore) and status:todo', [3]],
    ['type:bug -status:todo', [5, 8]],
    ['type:bug not status:todo', [5, 8]],
    ['--type:bug', [1, 5, 8]],
    ['not not type:bug', [1, 5, 8]],
    ['-not type:bug', [1, 5, 8]],
    ['not -not type:bug', [2, 3, 4, 6, 7]],
    ['-(-(type:bug))', [1, 5, 8]],
    ['-type:bug or -status:todo', [2, 3, 4, 5, 6, 7, 8]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('keeps one "not" for an odd number of negations and none for an even number', () => {
    expect(parsed('---a').filter).toMatchObject({ kind: 'not', child: { kind: 'term' } });
    expect(parsed('--a').filter).toMatchObject({ kind: 'term' });
    expect(parsed('not not not not a').filter).toMatchObject({ kind: 'term' });
  });

  it('never leaves a "not" straight over another one', () => {
    expect(parsed('-(-a)').filter).toMatchObject({ kind: 'term', position: 3, length: 1 });
    expect(parsed('not (not (a or b))').filter).toMatchObject({ kind: 'or', position: 10 });
    expect(parsed('-(---a)').filter).toMatchObject({ kind: 'term' });
    expect(parsed('-(--a)').filter).toMatchObject({ kind: 'not', child: { kind: 'term' } });
    expect(parsed('-(-a -b)').filter).toMatchObject({
      kind: 'not',
      child: { kind: 'and', children: [{ kind: 'not' }, { kind: 'not' }] },
    });
  });

  it('reads a "-" inside a word as part of the word', () => {
    expect(matching('sign-in')).toEqual([4]);
    expect(matching('label:area-auth')).toEqual([1]);
    expect(matching('-sign-in')).toEqual([1, 2, 3, 5, 6, 7, 8]);
  });
});

describe('the words or, and, not', () => {
  const tickets = [ticket(1, { title: 'black or white' }), ticket(2, { title: 'knot and bolt' })];

  it('are text when they are quoted, have a field, or stand in a list', () => {
    expect(matching('"or"', tickets)).toEqual([1]);
    expect(matching('"and"', tickets)).toEqual([2]);
    expect(matching('"not"', tickets)).toEqual([2]);
    expect(matching('text:or', tickets)).toEqual([1]);
    expect(matching('title:not', tickets)).toEqual([2]);
    expect(matching('or,and', tickets)).toEqual([1, 2]);
  });

  it('are text when they are part of a longer word', () => {
    expect(parsed('order').filter).toMatchObject({ field: 'text', values: [{ text: 'order' }] });
    expect(parsed('android nothing').filter).toMatchObject({ kind: 'and' });
  });
});

describe('an empty query', () => {
  it.each(['', '   ', '\n\t '])('%j matches every ticket', (text) => {
    const query = parsed(text);
    expect(query).toEqual({ source: text, filter: null, sort: [] });
    expect('limit' in query).toBe(false);
    expect(matching(text)).toEqual(ALL);
  });

  it('may still sort and limit', () => {
    expect(parsed('sort:rank limit:2')).toEqual({
      source: 'sort:rank limit:2',
      filter: null,
      sort: [{ key: 'rank', descending: false }],
      limit: 2,
    });
    expect(running('sort:-rank limit:2')).toEqual([8, 7]);
  });
});

describe('quoting', () => {
  const tickets = [
    ticket(1, { title: 'say "hi" now' }),
    ticket(2, { title: 'back\\slash' }),
    ticket(3, { title: '5 * 3' }),
    ticket(4, { title: '5 x 3' }),
    ticket(5, { title: 'a,b (c)' }),
    ticket(6, { title: 'tab\\n' }),
  ];

  it.each([
    ['title:"say \\"hi\\""', [1]],
    ['title:"back\\\\slash"', [2]],
    ['title:back\\slash', [2]],
    ['title:"5 \\* 3"', [3]],
    ['title:"5 * 3"', [3, 4]],
    ['title:5*3', [3, 4]],
    ['title:"a,b (c)"', [5]],
    ['title:"tab\\n"', [6]],
    ['"a,b"', [5]],
    ['title:"a,b (c)","say"', [1, 5]],
    ['title:"5 x 3",back*', [2, 4]],
  ])('%s', (query, expected) => {
    expect(matching(query, tickets)).toEqual(expected);
  });

  it('keeps words together that would otherwise be two terms', () => {
    expect(matching('text:"login form"')).toEqual([1, 5, 8]);
    // Without quotes: "login" anywhere and "focus" anywhere.
    expect(matching('text:login focus')).toEqual([5]);
    expect(parsed('text:login form').filter).toMatchObject({ kind: 'and' });
  });

  it('turns a whole term into plain text', () => {
    expect(parsed('"sort:rank"')).toMatchObject({
      sort: [],
      filter: { field: 'text', values: [{ kind: 'pattern', text: 'sort:rank' }] },
    });
    expect(parsed('"status:todo"').filter).toMatchObject({ field: 'text' });
    expect(parsed('"(a)"').filter).toMatchObject({ values: [{ text: '(a)' }] });
  });

  it('does not change a value from a fixed list', () => {
    expect(matching('status:"todo"')).toEqual([1, 3]);
    expect(matching('sprint:"active"')).toEqual([1, 2, 3, 6, 8]);
    expect(matching('label:"area-auth"')).toEqual([1]);
  });

  it('reads a quote in the middle of a word as a plain character', () => {
    expect(parsed('it"s').filter).toMatchObject({ values: [{ text: 'it"s', parts: ['it"s'] }] });
  });
});

describe('values without quotes', () => {
  it('may hold colons', () => {
    expect(matching('assignee:agent:claude')).toEqual([1, 3, 5]);
    expect(matching('pr:https://example.com/clara/pull/42')).toEqual([6]);
    expect(parsed('text:a:b=c<d').filter).toMatchObject({ values: [{ text: 'a:b=c<d' }] });
  });

  it('may hold parentheses that pair up, and end at one that does not', () => {
    expect(parsed('title:(a) text:f(x)').filter).toMatchObject({
      children: [{ values: [{ text: '(a)' }] }, { values: [{ text: 'f(x)' }] }],
    });
    expect(matching('(title:login)')).toEqual([1, 5]);
    expect(matching('(title:login or title:sign-in)')).toEqual([1, 4, 5]);
  });

  it('end bare text at any parenthesis', () => {
    expect(parsed('a(b)').filter).toMatchObject({
      kind: 'and',
      children: [{ values: [{ text: 'a' }] }, { values: [{ text: 'b' }] }],
    });
  });
});

describe('wildcards', () => {
  it('match any run of characters, also an empty one', () => {
    expect(matchesWhole(['', ''], '')).toBe(true);
    expect(matchesWhole(['', ''], 'anything')).toBe(true);
    expect(matchesWhole(['agent:', ''], 'agent:')).toBe(true);
    expect(matchesWhole(['agent:', ''], 'agent:claude')).toBe(true);
    expect(matchesWhole(['agent:', ''], 'an agent:claude')).toBe(false);
    expect(matchesWhole(['', 'x', ''], 'axb')).toBe(true);
    expect(matchesWhole(['', 'x', ''], 'ab')).toBe(false);
    expect(matchesWhole(['a', 'b', 'c'], 'abc')).toBe(true);
    expect(matchesWhole(['a', 'b', 'c'], 'a-b-b-c')).toBe(true);
    expect(matchesWhole(['a', 'x', 'c'], 'abc')).toBe(false);
  });

  it('never use one character for two parts of a pattern', () => {
    expect(matchesWhole(['a', 'a'], 'a')).toBe(false);
    expect(matchesWhole(['a', 'a'], 'aa')).toBe(true);
    expect(matchesWhole(['ab', 'bc'], 'abc')).toBe(false);
    expect(matchesWhole(['ab', 'bc'], 'abbc')).toBe(true);
    expect(matchesWhole(['a', 'c', 'c'], 'abc')).toBe(false);
    expect(matchesWhole(['a', 'c', 'c'], 'abcc')).toBe(true);
    expect(matchesWithin(['ab', 'bc'], 'abc')).toBe(false);
    expect(matchesWithin(['ab', 'bc'], 'xabbcx')).toBe(true);
  });

  it('without one, match the whole text or a part of it', () => {
    expect(matchesWhole(['urgent'], 'urgent')).toBe(true);
    expect(matchesWhole(['urgent'], 'urgently')).toBe(false);
    expect(matchesWithin(['urgent'], 'most urgently')).toBe(true);
    expect(matchesWithin(['b', 'a'], 'ab')).toBe(false);
    expect(matchesWithin([''], '')).toBe(true);
  });

  it('stay quick for a pattern with many of them', () => {
    const parts = [...Array.from({ length: 500 }, () => 'a'), 'b'];
    const text = 'a'.repeat(200_000);
    expect(matchesWhole(parts, text)).toBe(false);
    expect(matchesWithin(parts, text)).toBe(false);
    expect(matchesWhole([...parts, ''], `${text}b`)).toBe(true);
  });

  it('work in a whole query', () => {
    const stars = `title:${'*a'.repeat(900)}`;
    const long = [ticket(1, { title: 'a'.repeat(5000) }), ticket(2, { title: 'a'.repeat(899) })];
    expect(matching(stars, long)).toEqual([1]);
  });
});

describe('limits on the text of a query', () => {
  it(`accepts ${MAX_QUERY_LENGTH} characters and refuses one more`, () => {
    const longest = `title:${'a'.repeat(MAX_QUERY_LENGTH - 6)}`;
    expect(parseQuery(longest).ok).toBe(true);
    expect(parseQuery(`${longest}a`)).toEqual({
      ok: false,
      error: {
        message: 'A query can be at most 2000 characters long, and this one has 2001. Shorten it.',
        position: 2000,
        length: 1,
      },
    });
  });

  it(`accepts parentheses ${MAX_QUERY_DEPTH} deep and refuses one more`, () => {
    const nested = (depth: number) => `${'('.repeat(depth)}type:bug${')'.repeat(depth)}`;
    expect(matching(nested(MAX_QUERY_DEPTH))).toEqual([1, 5, 8]);
    expect(parseQuery(nested(MAX_QUERY_DEPTH + 1))).toEqual({
      ok: false,
      error: {
        message: 'Parentheses can be nested at most 50 deep. Write the query with fewer levels.',
        position: 50,
        length: 1,
      },
    });
  });

  it('counts the depth of negated groups too', () => {
    const nested = (depth: number) => `${'-('.repeat(depth)}type:bug${')'.repeat(depth)}`;
    expect(matching(nested(MAX_QUERY_DEPTH))).toEqual([1, 5, 8]);
    expect(parseQuery(nested(MAX_QUERY_DEPTH + 1)).ok).toBe(false);
  });

  it('does not let a long run of negations or alternatives overflow anything', () => {
    expect(matching(`${'-'.repeat(1001)}type:bug`)).toEqual([2, 3, 4, 6, 7]);
    const many = Array.from({ length: 180 }, (_unused, index) => `id:${index + 1}`).join(' or ');
    expect(matching(many, BOARD, context())).toEqual(ALL);
  });
});
