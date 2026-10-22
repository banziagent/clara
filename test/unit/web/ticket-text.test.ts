/** The panel's handoff split: the note apart, and every task box still ticking its own line. */
import { describe, expect, it } from 'vitest';
import { renderTicketText, setTask } from '../../../web/lib/markdown-html.js';
import { criteriaOf, splitHandoff } from '../../../web/lib/ticket-text.js';

/** Ticks the n-th box drawn from `rest`, through the whole text, as the panel does. */
function tick(body: string, n: number): string | undefined {
  const parts = splitHandoff(body);
  const offset = renderTicketText(parts.rest, { tasks: true }).tasks[n];
  if (offset === undefined) return undefined;
  return setTask(body, parts.whole(offset), true);
}

describe('splitHandoff', () => {
  it('leaves text with no handoff as it is', () => {
    const body = 'Intro\n\n## Acceptance criteria\n\n- [ ] one\n';
    const parts = splitHandoff(body);
    expect(parts).toMatchObject({ rest: body, handoff: undefined });
    expect(parts.whole(7)).toBe(7);
    expect(tick(body, 0)).toBe('Intro\n\n## Acceptance criteria\n\n- [x] one\n');
  });

  it('takes the handoff out, and boxes after it still tick their own line', () => {
    const body =
      '## Acceptance criteria\n\n- [ ] one\n\n## Handoff\n\nDone the parser; tests next.\n- [ ] a box in the note\n\n## Notes\n\n- [ ] later\n';
    const parts = splitHandoff(body);
    expect(parts.handoff).toBe('Done the parser; tests next.\n- [ ] a box in the note');
    expect(parts.rest).toBe('## Acceptance criteria\n\n- [ ] one\n\n## Notes\n\n- [ ] later\n');
    expect(tick(body, 0)).toContain('- [x] one');
    const later = tick(body, 1);
    expect(later).toContain('- [x] later');
    expect(later).toContain('- [ ] a box in the note');
    expect(later).toContain('- [ ] one');
  });

  it('handles a handoff that comes first or last', () => {
    const first = '## Handoff\n\nNote\n\n## Acceptance criteria\n\n- [ ] one\n- [ ] two\n';
    expect(splitHandoff(first).handoff).toBe('Note');
    expect(tick(first, 1)).toBe(
      '## Handoff\n\nNote\n\n## Acceptance criteria\n\n- [ ] one\n- [x] two\n',
    );
    const last = '- [ ] one\n\n## Handoff\n\nNote';
    expect(splitHandoff(last)).toMatchObject({ rest: '- [ ] one\n\n', handoff: 'Note' });
    expect(tick(last, 0)).toBe('- [x] one\n\n## Handoff\n\nNote');
  });

  it('shows no note for an empty handoff section', () => {
    expect(splitHandoff('## Handoff\n\n\n## Notes\n').handoff).toBeUndefined();
  });
});

describe('criteriaOf', () => {
  it('counts the acceptance criteria as the board does', () => {
    expect(criteriaOf('## Acceptance criteria\n\n- [x] one\n- [ ] two\n- [x] three\n')).toEqual({
      done: 2,
      total: 3,
    });
    expect(criteriaOf('No criteria here.')).toEqual({ done: 0, total: 0 });
  });
});
