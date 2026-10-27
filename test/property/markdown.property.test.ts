/**
 * Properties of the task boxes in ticket text. The board ticks a box by changing one
 * character in the text at the place the render found for it; whatever the text around it,
 * that must tick that box and no other, or tick nothing at all.
 */
import { describe, expect, it } from 'vitest';
import { renderTicketText, setTask } from '../../web/lib/markdown-html.js';
import { fc } from '../helpers/property.js';

/** The boxes as drawn: ticked or not, in order. */
function boxes(html: string): boolean[] {
  return [...html.matchAll(/<input [^>]*>/g)].map((match) => / checked/.test(match[0]));
}

// Lines that make the awkward cases: the same words as a task in code, in HTML, in a quote,
// nested, loose, tabbed, numbered, and line endings of either kind.
const line = fc.constantFrom(
  '- [ ] ship it',
  '- [x] ship it',
  '  - [ ] ship it',
  '* [X] ship it',
  '1. [ ] ship it',
  '-\t[ ] ship it',
  '> - [ ] ship it',
  '- [ ]',
  '```',
  '~~~',
  '    - [ ] ship it',
  '<div>',
  '</div>',
  '',
  'Plain words.',
  '## A heading',
);

const document = fc
  .tuple(fc.array(line, { minLength: 1, maxLength: 14 }), fc.boolean())
  .map(([lines, crlf]) => lines.join(crlf ? '\r\n' : '\n'));

describe('task boxes', () => {
  it('ticking a placed box changes that box and no other', () => {
    fc.assert(
      fc.property(document, fc.nat(), (text, pick) => {
        const { html, tasks } = renderTicketText(text, { tasks: true });
        const drawn = boxes(html);
        if (tasks.length === 0) return;
        expect(tasks).toHaveLength(drawn.length);
        const index = pick % tasks.length;
        const was = drawn[index] as boolean;
        const changed = setTask(text, tasks[index] as number, !was);
        expect(changed).toBeDefined();
        const after = boxes(renderTicketText(changed as string, { tasks: true }).html);
        expect(after).toEqual(drawn.map((ticked, at) => (at === index ? !was : ticked)));
      }),
      { numRuns: 3000 },
    );
  });
});
