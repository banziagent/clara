/** What a carried-on chat hears first (D-171): what others did on its ticket while it was away. */
import { describe, expect, it } from 'vitest';
import { SINCE_LIMIT, sinceLastTime } from '../../../library/context/since.js';
import type { Event } from '../../../library/model/types.js';

let n = 0;
function event(kind: string, actor: string, ts: string, data?: Record<string, unknown>): Event {
  n += 1;
  return { v: 1, id: `E${n}`, ts, actor, kind, ticket: 'GEN-1', ...(data && { data }) };
}

const LEFT = '2026-11-27T10:00:00Z';

describe('sinceLastTime', () => {
  it('lists review notes, answers, comments, moves and edits by others, oldest first', () => {
    const said = sinceLastTime(
      [
        event('commented', 'ada', '2026-11-27T09:00:00.000Z', { text: 'Before, so not said.' }),
        event('changes_requested', 'ada', '2026-11-27T11:00:00.000Z', { note: 'Single use.' }),
        event('commented', 'agent:claude', '2026-11-27T11:30:00.000Z', { text: 'Mine.' }),
        event('answered', 'raj', '2026-11-27T12:00:00.000Z', { question: 'EU?', answer: 'Yes.' }),
        event('updated', 'ada', '2026-11-27T12:30:00.000Z', { fields: ['points'], why: 'Bigger.' }),
        event('moved', 'ada', '2026-11-27T13:00:00.000Z', { to: 'in_progress' }),
        event('commented', 'ada', '2026-11-27T13:30:00.000Z', { text: 'Ship it\n  today.' }),
      ],
      'GEN-1',
      LEFT,
      'agent:claude',
    );
    expect(said).toBe(
      [
        'Since this chat last ran on GEN-1:',
        '',
        '- ada asked for changes: Single use.',
        '- raj answered "EU?": Yes.',
        '- ada changed the points: Bigger.',
        '- ada moved it to in progress.',
        '- ada commented: Ship it today.',
        '',
        'Read the ticket again with clara_context before you carry on, and answer what was asked.',
      ].join('\n'),
    );
  });

  it('says nothing when no one else did anything, and counts what it leaves out', () => {
    expect(sinceLastTime([], 'GEN-1', LEFT, 'agent:claude')).toBeUndefined();
    const many = Array.from({ length: SINCE_LIMIT + 3 }, (_, at) =>
      event('commented', 'ada', `2026-11-27T11:${String(at).padStart(2, '0')}:00Z`, {
        text: `Note ${at}`,
      }),
    );
    const said = sinceLastTime(many, 'GEN-1', LEFT, 'agent:claude') as string;
    expect(said).toContain('- 3 earlier changes, not listed.');
    expect(said).not.toContain('Note 2\n');
    expect(said).toContain(`Note ${SINCE_LIMIT + 2}`);
  });
});
