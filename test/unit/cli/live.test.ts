/**
 * Drawing the live views (D4): `clara board --watch` and `clara top` are pure functions of
 * what was read and the size of the window, so every frame can be held to exact lines, and
 * no frame is ever taller or wider than its window.
 */
import { describe, expect, it } from 'vitest';
import { type BoardState, boardColumns, boardScreen } from '../../../cli/board-view.js';
import { paint, width } from '../../../cli/colour.js';
import {
  fitSections,
  type Section,
  type Shown,
  screenLines,
  statusLine,
} from '../../../cli/live.js';
import type { Printer } from '../../../cli/print.js';
import { activity, type TopState, topScreen } from '../../../cli/top.js';
import type { Ask } from '../../../library/model/ask.js';
import type { RunLogLine, RunRecord } from '../../../library/model/run.js';
import { makeTicket } from '../../helpers/factory.js';

const off = paint(false);
const printer: Printer = { paint: off, columns: 100, actor: 'ada' };
const AT = new Date('2026-11-16T09:00:00Z');

function section(name: string, size: number, cap?: number): Section {
  return {
    header: name,
    size,
    ...(cap !== undefined && { cap }),
    rows: (count) => Array.from({ length: count }, (_, index) => `  ${name}-${index + 1}`),
    more: (hidden) => `  and ${hidden} more`,
  };
}

function shown<S>(state: S, change: Partial<Shown<S>> = {}): Shown<S> {
  return { state, changed: AT, moved: false, now: AT, keys: true, ...change };
}

describe('fitSections', () => {
  it('shows every row of every section, a cap aside, with room enough', () => {
    expect(fitSections([section('a', 2), section('b', 3, 1)], Number.POSITIVE_INFINITY)).toEqual([
      'a',
      '  a-1',
      '  a-2',
      '',
      'b',
      '  b-1',
      '  and 2 more',
    ]);
  });

  it('takes rows from the section showing the most until it fits, and says how many', () => {
    const lines = fitSections([section('a', 2), section('b', 6)], 7);
    expect(lines).toEqual(['a', '  a-1', '  a-2', '', 'b', '  b-1', '  and 5 more']);
  });

  it('on a tie, takes from a capped section first', () => {
    const lines = fitSections([section('a', 3, 2), section('b', 2)], 7);
    expect(lines).toEqual(['a', '  a-1', '  and 2 more', '', 'b', '  b-1', '  b-2']);
  });

  it('keeps every heading, even when they alone do not fit', () => {
    const lines = fitSections([section('a', 3), section('b', 3)], 2);
    expect(lines).toEqual(['a', '  and 3 more', '', 'b', '  and 3 more']);
  });

  it('shows a section with no rows as its heading alone', () => {
    expect(fitSections([section('a', 0), section('b', 1)], 10)).toEqual(['a', '', 'b', '  b-1']);
  });
});

describe('screenLines', () => {
  it('puts the status line last, below the body', () => {
    expect(screenLines(off, ['one', 'two'], 'status', 20, 5)).toEqual(['one', 'two', 'status']);
  });

  it('cuts a body too tall and says how many lines it left out', () => {
    expect(screenLines(off, ['1', '2', '3', '4', '5'], 'status', 60, 4)).toEqual([
      '1',
      '2',
      '… 3 more lines; a taller window shows them',
      'status',
    ]);
  });

  it('cuts every line to the width, with an ellipsis', () => {
    expect(screenLines(off, ['a long line of text'], 'a status line', 8, 3)).toEqual([
      'a long …',
      'a statu…',
    ]);
  });

  it('shows only the status line on a screen one line high, and nothing on none', () => {
    expect(screenLines(off, ['1'], 'status', 20, 1)).toEqual(['status']);
    expect(screenLines(off, ['1'], 'status', 20, 0)).toEqual([]);
  });

  it('cuts nothing for a frame in a pipe', () => {
    const long = 'x'.repeat(200);
    expect(screenLines(off, [long], 'status', 10, Number.POSITIVE_INFINITY)).toEqual([
      long,
      'status',
    ]);
  });
});

describe('statusLine', () => {
  it('says when it was read, and that q quits on a terminal that sends keys', () => {
    expect(statusLine(off, shown(null), ['3 tickets'])).toBe(
      'Read at 09:00:00 UTC · 3 tickets · q quits',
    );
  });

  it('says when it last changed, and that Ctrl-C stops without keys', () => {
    const at = new Date('2026-11-16T10:11:12Z');
    expect(statusLine(off, shown(null, { changed: at, moved: true, keys: false }), [])).toBe(
      'Changed at 10:11:12 UTC · Ctrl-C stops',
    );
  });
});

function boardState(count: number, query = ''): BoardState {
  const tickets = Array.from({ length: count }, (_, index) =>
    makeTicket({
      id: `APP-${index + 1}`,
      title: `Ticket number ${index + 1}`,
      type: 'task',
      status: index % 2 === 0 ? 'todo' : 'in_progress',
      ...(index === 1 && { assignee: 'ada' }),
    }),
  );
  return { columns: boardColumns(tickets), query, warnings: [] };
}

describe('boardScreen', () => {
  it('draws the board, then the status line with the count and the query', () => {
    expect(boardScreen(printer, shown(boardState(3, 'label:ui')), 60, 30)).toEqual([
      'backlog (0)',
      '',
      'todo (2)',
      '  APP-1  p2  Ticket number 1',
      '  APP-3  p2  Ticket number 3',
      '',
      'in progress (1)',
      '  APP-2  p2  Ticket number 2  ada (you)',
      '',
      'blocked (0)',
      '',
      'in review (0)',
      '',
      'done (0)',
      'Read at 09:00:00 UTC · 3 tickets · label:ui · q quits',
    ]);
  });

  it('leaves tickets out of the fullest status first in a short window, and says where they are', () => {
    const lines = boardScreen(printer, shown(boardState(20)), 60, 16);
    expect(lines).toHaveLength(16);
    expect(lines).toContain('  and 9 more: clara list status:todo');
    expect(lines).toContain('  and 9 more: clara list status:in_progress');
    expect(lines.at(-1)).toContain('20 tickets');
  });

  it('is never taller or wider than its window', () => {
    const state = boardState(40);
    for (const height of [1, 2, 5, 9, 14, 30, 80]) {
      for (const columns of [10, 24, 50, 120]) {
        const lines = boardScreen(printer, shown(state), columns, height);
        expect(lines.length).toBeLessThanOrEqual(height);
        for (const line of lines) expect(width(line)).toBeLessThanOrEqual(columns);
      }
    }
  });

  it('shows why the board cannot be read now, above what it read last', () => {
    const lines = boardScreen(
      printer,
      shown(boardState(1), {
        problem: { message: 'config.yaml does not parse.', hint: 'Fix it.' },
      }),
      80,
      30,
    );
    expect(lines.slice(0, 4)).toEqual([
      'Cannot read it now: config.yaml does not parse.',
      'Fix it.',
      '',
      'backlog (0)',
    ]);
  });

  it('shows the warnings reading the board gave', () => {
    const state = { ...boardState(1), warnings: ['tickets/APP-9.md does not parse.'] };
    expect(boardScreen(printer, shown(state), 80, 30)[0]).toBe(
      'warning: tickets/APP-9.md does not parse.',
    );
  });
});

function run(id: string, ticket: string, change: Partial<RunRecord> = {}): RunRecord {
  return {
    v: 1,
    id,
    purpose: 'work',
    ticket,
    agent: 'claude',
    adapter: 'claude',
    model: null,
    permissions: 'guarded',
    by: 'ada',
    branch: `clara/${ticket}`,
    base: 'main',
    worktree: `/home/dev/.clara-pm/worktrees/app/${ticket}`,
    session: null,
    state: 'finished',
    outcome: 'review',
    reason: 'The work passed its checks.',
    started: '2026-11-16T08:00:00Z',
    ended: '2026-11-16T08:20:00Z',
    host: 'laptop',
    conductor_pid: 4242,
    agent_pid: null,
    attempts: [],
    usage: { cost_usd: 1.25, input_tokens: 1200, output_tokens: 800, turns: 9 },
    session_cost_usd: 1.25,
    limits: { max_minutes: 45, max_turns: 60, max_budget_usd: 5 },
    events: 0,
    ...change,
  };
}

const line = (event: RunLogLine['event'], ts = '2026-11-16T08:59:48Z'): RunLogLine => ({
  ts,
  attempt: 1,
  event,
});

function topState(change: Partial<TopState> = {}): TopState {
  return {
    going: [
      {
        run: run('01J9ZK3V0QF3M7S9W2X4Y6Z8B0', 'APP-2', {
          state: 'running',
          outcome: null,
          reason: null,
          ended: null,
          started: '2026-11-16T08:57:00Z',
          usage: { cost_usd: 0.5, input_tokens: 300, output_tokens: 100, turns: 2 },
        }),
        last: line({ type: 'tool', name: 'Edit', summary: 'Edit: library/cache.ts' }),
      },
    ],
    ready: [
      {
        ticket: { id: 'APP-3', title: 'Cache the board', priority: 'p1', type: 'task' },
        carriesOn: false,
      },
    ],
    waiting: [],
    ended: [run('01J9ZK3V0QF3M7S9W2X4Y6Z8A0', 'APP-1')],
    day: { ceiling: 20, spent: 1.25, reserved: 5, left: 13.75, frees: null },
    ...change,
  };
}

describe('topScreen', () => {
  it('shows each run going with its time, spend, turns and last activity, then what is next', () => {
    expect(topScreen(off, shown(topState()), 100, 30)).toEqual([
      'Agent runs on this machine · $1.25 spent in the last 24 hours, of a $20.00 daily ceiling',
      '',
      'Going (1)',
      '  APP-2  running  agent:claude  3 min  $0.50  2 turns  12 s ago Edit: library/cache.ts',
      '',
      'Ready for an agent (1) · clara work starts these',
      '  APP-3  p1  Cache the board',
      '',
      'Ended in the last 24 hours (1)',
      '  APP-1  handed in  agent:claude  20 min  $1.25  9 turns  The work passed its checks.',
      'Read at 09:00:00 UTC · now 09:00:00 UTC · q quits',
    ]);
  });

  it('says a run going has done nothing yet, and lists the questions waiting', () => {
    const state = topState({
      going: [{ run: (topState().going[0] as { run: RunRecord }).run }],
      waiting: [
        {
          v: 1,
          id: '01J9ZK3V0QF3M7S9W2X4Y6Z8Q0',
          run: '01J9ZK3V0QF3M7S9W2X4Y6Z8B0',
          ticket: 'APP-2',
          agent: 'agent:claude',
          tool: 'Bash',
          input: JSON.stringify({ command: 'npm publish' }),
          asked: '2026-11-16T08:59:00Z',
          answer: null,
        } satisfies Ask,
      ],
    });
    const lines = topScreen(off, shown(state), 120, 30);
    expect(lines).toContain('  APP-2  running  agent:claude  3 min  $0.50  2 turns  nothing yet');
    expect(lines).toContain(
      'Waiting for you (1) · clara allow <id> or clara deny <id> "why", in another terminal',
    );
    expect(lines.find((each) => each.startsWith('  APP-2  asks'))).toContain('npm publish');
  });

  it('is never taller or wider than its window', () => {
    const many = topState({
      ended: Array.from({ length: 30 }, (_, index) =>
        run(`01J9ZK3V0QF3M7S9W2X4Y6Z8${String(index).padStart(2, '0')}`, `APP-${index + 10}`),
      ),
    });
    for (const height of [1, 3, 8, 20, 60]) {
      for (const columns of [12, 40, 100]) {
        const lines = topScreen(off, shown(many), columns, height);
        expect(lines.length).toBeLessThanOrEqual(height);
        for (const each of lines) expect(width(each)).toBeLessThanOrEqual(columns);
      }
    }
    expect(topScreen(off, shown(many), 100, 60)).toContain('  and 20 more: clara runs lists them');
  });
});

describe('activity', () => {
  it('says each kind of event in a line', () => {
    expect(activity(line({ type: 'session', id: 's1' }))).toBe('started its session');
    expect(activity(line({ type: 'text', text: 'Reading the cache.\nThen more.' }))).toBe(
      'Reading the cache.',
    );
    expect(activity(line({ type: 'tool', name: 'Bash', summary: 'Bash: npm test' }))).toBe(
      'Bash: npm test',
    );
    expect(
      activity(line({ type: 'permission_request', tool: 'Bash', summary: 'Bash: npm publish' })),
    ).toBe('asks Bash: npm publish');
    expect(
      activity(line({ type: 'permission_denied', tool: 'Bash', summary: 'Bash: rm -rf /' })),
    ).toBe('refused Bash: rm -rf /');
    expect(
      activity(
        line({
          type: 'usage',
          input_tokens: 1,
          output_tokens: 1,
          turns: 3,
          cost_usd: 0.25,
          cumulative: false,
        }),
      ),
    ).toBe('3 turns, $0.25');
    expect(activity(line({ type: 'result', ok: true, text: 'Handed in.' }))).toBe(
      'done Handed in.',
    );
    expect(activity(line({ type: 'error', message: 'No network.' }))).toBe('error No network.');
    expect(activity(line({ type: 'later' } as unknown as RunLogLine['event']))).toBe('later');
  });
});
