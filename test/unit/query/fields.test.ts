import { describe, expect, it } from 'vitest';
import {
  compileQuery,
  QUERY_FIELDS,
  QUERY_FLAGS,
  QUERY_PRESENCE,
  type Query,
  type QueryTermField,
  type QueryValue,
} from '../../../library/query/index.js';
import { BOARD, context, matching, parsed, ticket } from './board.js';

const ALL = [1, 2, 3, 4, 5, 6, 7, 8];

function without(...numbers: number[]): number[] {
  return ALL.filter((number) => !numbers.includes(number));
}

describe('fields with a fixed list of values', () => {
  it.each([
    ['status:todo', [1, 3]],
    ['status:todo,in_progress', [1, 2, 3, 8]],
    ['status:DONE', [6]],
    ['status=blocked', [5]],
    ['type:bug', [1, 5, 8]],
    ['type:epic,spike', [4, 7]],
    ['TYPE:Chore', [6]],
    ['priority:p1', [2, 4, 8]],
    ['priority:p0,p3', [1, 5]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it.each([
    ['priority=p0', [1]],
    ['priority<p1', [1]],
    ['priority<=p1', [1, 2, 4, 8]],
    ['priority>p1', [3, 5, 6, 7]],
    ['priority>=p3', [5]],
    ['priority<p0', []],
  ])('compares priorities by number: %s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });
});

describe('assignee', () => {
  it.each([
    ['assignee:ada', [6, 8]],
    ['assignee:ADA', [6, 8]],
    ['assignee:agent:claude', [1, 3, 5]],
    ['assignee:agent:*', [1, 2, 3, 5]],
    ['assignee:*c*', [1, 2, 3, 5]],
    ['assignee:a*a', [6, 8]],
    ['assignee:*', [1, 2, 3, 5, 6, 8]],
    ['assignee:me', [6, 8]],
    ['assignee:Me', [6, 8]],
    ['assignee:none', [4, 7]],
    ['assignee:me,none', [4, 6, 7, 8]],
    ['assignee:@ada', [6, 8]],
    ['assignee:@me', [6, 8]],
    ['assignee:ad', []],
    ['-assignee:agent:*', [4, 6, 7, 8]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('matches nothing for "me" when the context does not say who is asking', () => {
    const { me: _me, ...anonymous } = context();
    expect(matching('assignee:me', BOARD, anonymous)).toEqual([]);
    expect(matching('is:mine', BOARD, anonymous)).toEqual([]);
    expect(matching('-is:mine', BOARD, anonymous)).toEqual(ALL);
  });

  it('compares "me" without regard to case', () => {
    expect(matching('assignee:me', BOARD, context({ me: 'AGENT:Claude' }))).toEqual([1, 3, 5]);
  });

  it('reads a quoted "none" or "me" as a name', () => {
    const tickets = [ticket(1, { assignee: 'none' }), ticket(2, { assignee: 'me' }), ticket(3)];
    expect(matching('assignee:"none"', tickets)).toEqual([1]);
    expect(matching('assignee:"me"', tickets)).toEqual([2]);
    expect(matching('assignee:none', tickets)).toEqual([3]);
  });

  it('keeps a value that is only @ signs as it is', () => {
    expect(parsed('assignee:@').filter).toMatchObject({
      values: [{ kind: 'pattern', text: '@', parts: ['@'] }],
    });
    expect(parsed('assignee:@@agent:*').filter).toMatchObject({
      values: [{ kind: 'pattern', text: 'agent:*', parts: ['agent:', ''] }],
    });
  });
});

describe('labels', () => {
  it.each([
    ['label:urgent', [1, 6]],
    ['labels:WONTFIX', [3, 5]],
    ['label:area-*', [1]],
    ['label:urgent,docs', [1, 2, 6]],
    ['label:urg', []],
    ['label:*', [1, 2, 3, 5, 6]],
    ['-label:*', [4, 7, 8]],
    ['label:urgent label:area-auth', [1]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });
});

describe('fields that hold ticket ids', () => {
  it.each([
    ['id:3', [3]],
    ['id:#7', [7]],
    ['id:gen-3,GEN-5', [3, 5]],
    ['id:OLD-3', []],
    ['epic:GEN-4', [1, 2, 5, 8]],
    ['epic:4', [1, 2, 5, 8]],
    ['epic:gen-4', [1, 2, 5, 8]],
    ['epic:none', [3, 4, 6, 7]],
    ['epic:none,4', ALL],
    ['parent:2', [3]],
    ['parent:none', without(3)],
    ['depends_on:GEN-1', [2, 5]],
    ['needs:2', [5]],
    ['deps:gen-2,#1', [2, 5]],
    ['depends_on:none', without(2, 5)],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('compares a bare number by number and a full id by its whole text', () => {
    const tickets = [ticket(3), ticket(13), { ...ticket(3), id: 'OLD-3' }];
    expect(matching('id:3', tickets).length).toBe(2);
    expect(matching('id:OLD-3', tickets).length).toBe(1);
    expect(matching('id:old-3', tickets).length).toBe(1);
    expect(matching('id:13', tickets)).toEqual([13]);
  });
});

describe('sprint', () => {
  it.each([
    ['sprint:active', [1, 2, 3, 6, 8]],
    ['sprint:ACTIVE', [1, 2, 3, 6, 8]],
    ['sprint:S1', [5]],
    ['sprint:s2', [1, 2, 3, 6, 8]],
    ['sprint:2', [1, 2, 3, 6, 8]],
    ['sprint:1,2', [1, 2, 3, 5, 6, 8]],
    ['sprint:none', [4, 7]],
    ['sprint:S9', []],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('takes the active sprint from the context', () => {
    expect(matching('sprint:active', BOARD, context({ activeSprint: 's1' }))).toEqual([5]);
  });

  it('matches nothing for "active" when no sprint is active', () => {
    const { activeSprint: _active, ...idle } = context();
    expect(matching('sprint:active', BOARD, idle)).toEqual([]);
    expect(matching('sprint:active,none', BOARD, idle)).toEqual([4, 7]);
  });
});

describe('release', () => {
  it.each([
    ['release:v0.2.0', [7]],
    ['release:V0.2.0', [7]],
    ['release:v0.*', [7]],
    ['release:v0.2', []],
    ['release:none', without(7)],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('reads a quoted "none" as a name', () => {
    const tickets = [ticket(1, { release: 'none' }), ticket(2)];
    expect(matching('release:"none"', tickets)).toEqual([1]);
    expect(matching('release:none', tickets)).toEqual([2]);
  });
});

describe('points', () => {
  it.each([
    ['points:3', [2, 3]],
    ['points=5', [1, 8]],
    ['points:3,8', [2, 3, 5]],
    ['points<3', [6]],
    ['points<=3', [2, 3, 6]],
    ['points>3', [1, 5, 8]],
    ['points>=3', [1, 2, 3, 5, 8]],
    ['points>2.5', [1, 2, 3, 5, 8]],
    ['points:03.0', [2, 3]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('never matches a ticket that has no points', () => {
    expect(matching('points>=0')).toEqual([1, 2, 3, 5, 6, 8]);
    expect(matching('points<1000')).toEqual([1, 2, 3, 5, 6, 8]);
    expect(matching('-points>=0')).toEqual([4, 7]);
  });
});

describe('text fields', () => {
  it.each([
    ['title:login', [1, 5]],
    ['title:LOGIN', [1, 5]],
    ['title:"login form"', [1, 5]],
    ['title:sign-in', [4]],
    ['title:log*focus', [5]],
    ['title:focus*log', []],
    ['title:the', [2, 3, 6]],
    ['title:passkeys,linter', [6, 7]],
    ['text:"login form"', [1, 5, 8]],
    ['text:gen-7', [7]],
    ['text:address', [1]],
    ['login', [1, 5, 8]],
    ['"login form" focus', [5]],
    ['login,passkeys', [1, 5, 7, 8]],
    ['branch:gen-2', [2]],
    ['branch:ONBOARDING', [2]],
    ['branch:clara/*guide', [2]],
    ['branch:gen-3', []],
    ['pr:pull/42', [6]],
    ['pr:42', [6]],
    ['pr:43', []],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('does not match text across the id, the title and the body', () => {
    const tickets = [ticket(1, { title: 'alpha', body: 'beta' })];
    expect(matching('text:alpha*beta', tickets)).toEqual([]);
    expect(matching('text:al*ha text:b*a', tickets)).toEqual([1]);
  });
});

describe('is:', () => {
  it.each([
    ['is:blocked', [5]],
    ['is:mine', [6, 8]],
    ['is:open', without(6)],
    ['is:done', [6]],
    ['is:overdue', [5]],
    ['is:unassigned', [4, 7]],
    ['is:epic', [4]],
    ['is:EPIC', [4]],
    ['is:done,blocked', [5, 6]],
    ['-is:open', [6]],
  ])('%s', (query, expected) => {
    expect(matching(query)).toEqual(expected);
  });

  it('asks the context whether a ticket is ready or stale', () => {
    const asked: string[] = [];
    const given = context({
      isReady: (one) => {
        asked.push(`ready ${one.id}`);
        return one.status === 'todo';
      },
      isStale: (one) => {
        asked.push(`stale ${one.id}`);
        return one.id === 'GEN-2';
      },
    });
    expect(matching('is:ready', BOARD, given)).toEqual([1, 3]);
    expect(matching('is:stale', BOARD, given)).toEqual([2]);
    expect(matching('is:ready,stale', BOARD.slice(0, 2), given)).toEqual([1, 2]);
    expect(asked.slice(-3)).toEqual(['ready GEN-1', 'ready GEN-2', 'stale GEN-2']);
  });

  it('calls the context callbacks as methods of the context', () => {
    const given = {
      ...context(),
      ready: 'GEN-4',
      isReady(one: { id: string }) {
        return one.id === this.ready;
      },
    };
    expect(matching('is:ready', BOARD, given)).toEqual([4]);
  });

  it('has a test for every flag in the table', () => {
    for (const flag of QUERY_FLAGS) expect(() => matching(`is:${flag}`)).not.toThrow();
  });
});

describe('has: and no:', () => {
  const present: Record<(typeof QUERY_PRESENCE)[number], number[]> = {
    assignee: [1, 2, 3, 5, 6, 8],
    points: [1, 2, 3, 5, 6, 8],
    labels: [1, 2, 3, 5, 6],
    epic: [1, 2, 5, 8],
    parent: [3],
    sprint: [1, 2, 3, 5, 6, 8],
    release: [7],
    deps: [2, 5],
    due: [1, 5, 6, 8],
    branch: [2],
    pr: [6],
    links: [7],
  };

  it.each(QUERY_PRESENCE)('has:%s and no:%s split the board in two', (what) => {
    expect(matching(`has:${what}`)).toEqual(present[what]);
    expect(matching(`no:${what}`)).toEqual(without(...present[what]));
  });

  it.each([
    ['has:label', 'has:labels'],
    ['no:depends_on', 'no:deps'],
    ['has:needs', 'has:deps'],
    ['HAS:Due', 'has:due'],
  ])('%s means %s', (written, meant) => {
    expect(matching(written)).toEqual(matching(meant));
  });

  it('takes a list as "any of"', () => {
    expect(matching('has:release,pr')).toEqual([6, 7]);
    expect(matching('no:assignee,points')).toEqual([4, 7]);
    expect(matching('no:sprint,due')).toEqual([2, 3, 4, 7]);
  });

  it('counts a link of either kind', () => {
    const tickets = [ticket(1, { links: { relates: [], duplicates: ['GEN-9'] } }), ticket(2)];
    expect(matching('has:links', tickets)).toEqual([1]);
  });
});

describe('the table of fields', () => {
  it('lists every field once, with an example that parses', () => {
    const names = QUERY_FIELDS.map((field) => field.name);
    expect(new Set(names).size).toBe(names.length);
    for (const field of QUERY_FIELDS) {
      expect(field.description.length).toBeGreaterThan(10);
      expect(field.description).not.toContain('|');
      expect(field.example.toLowerCase().startsWith(field.name)).toBe(true);
      expect(() => parsed(field.example)).not.toThrow();
    }
  });

  it('accepts every alias, every fixed value and every operator the table lists', () => {
    for (const field of QUERY_FIELDS) {
      const sample = field.example.slice(field.name.length).replace(/^[:<>=]+/, '');
      for (const alias of field.aliases) expect(() => parsed(`${alias}:${sample}`)).not.toThrow();
      for (const value of field.values)
        expect(() => parsed(`${field.name}:${value}`)).not.toThrow();
      for (const operator of field.operators) {
        const value = field.kind === 'date' ? '2026-11-16' : sample;
        expect(() => parsed(`${field.name}${operator}${value}`)).not.toThrow();
      }
    }
  });
});

describe('a tree built by hand', () => {
  function matchesWith(field: QueryTermField, value: QueryValue): number {
    const query: Query = {
      source: '',
      filter: { kind: 'term', field, operator: ':', values: [value], position: 0, length: 0 },
      sort: [],
    };
    const matches = compileQuery(query, context());
    return BOARD.filter((one) => matches(one)).length;
  }

  it('matches nothing where a value does not fit its field', () => {
    expect(matchesWith('title', { kind: 'word', text: 'todo' })).toBe(0);
    expect(matchesWith('title', { kind: 'keyword', text: 'none' })).toBe(0);
    expect(matchesWith('status', { kind: 'keyword', text: 'today' })).toBe(0);
    expect(matchesWith('status', { kind: 'pattern', text: 'todo', parts: ['todo'] })).toBe(0);
    expect(matchesWith('title', { kind: 'ticket', text: '1', number: 1 })).toBe(0);
    expect(matchesWith('points', { kind: 'duration', text: '7d', ms: 604_800_000 })).toBe(0);
  });

  it('matches as usual where the value fits', () => {
    expect(matchesWith('status', { kind: 'word', text: 'todo' })).toBe(2);
    expect(matchesWith('id', { kind: 'ticket', text: 'GEN-1', number: 1, key: 'gen' })).toBe(1);
  });
});
