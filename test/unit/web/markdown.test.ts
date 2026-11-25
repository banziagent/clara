/** Ticket text as HTML: hostile text stays text, links are safe, and task boxes map back. */
import { describe, expect, it } from 'vitest';
import { renderTicketText, safeHref, setTask } from '../../../web/lib/markdown-html.js';

const html = (text: string) => renderTicketText(text).html;

describe('renderTicketText', () => {
  it('shows raw HTML as text, never as markup', () => {
    const out = html(
      '<script>alert(1)</script>\n\nHi <img src=x onerror="alert(2)"> <input type="checkbox"> there',
    );
    expect(out).not.toMatch(/<script|<img|<input/i);
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(out).toContain('&lt;img src=x onerror=&quot;alert(2)&quot;&gt;');
  });

  it('links only to http, https and mailto, in a new tab without the opener', () => {
    const out = html(
      '[docs](https://example.com/a?b=1) [bad](javascript:alert(1)) [data](data:text/html,x) [mail](mailto:a@b.c)',
    );
    expect(out).toContain(
      '<a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">docs</a>',
    );
    expect(out).toContain(
      '<a href="mailto:a@b.c" target="_blank" rel="noopener noreferrer">mail</a>',
    );
    expect(out).not.toMatch(/javascript:|data:text/);
    expect(out).toContain('bad');
    expect(safeHref(' HTTPS://x.y ')).toBe('HTTPS://x.y');
    expect(safeHref('/relative')).toBeUndefined();
  });

  it('shows an image as a link to it, so nothing loads from another host', () => {
    const out = html('![the chart](https://example.com/c.png) ![](file:///etc/passwd)');
    expect(out).not.toContain('<img');
    expect(out).toContain(
      '<a href="https://example.com/c.png" target="_blank" rel="noopener noreferrer">the chart</a>',
    );
    expect(out).not.toContain('file:');
  });

  it("draws this board's attachments as images with no address, and nothing else", () => {
    const out = html('![the shot](attachments/GEN-12/shot.png)');
    expect(out).toContain(
      '<img class="attachment" alt="the shot" data-attachment="attachments/GEN-12/shot.png">',
    );
    expect(out).not.toContain('src=');
    for (const text of [
      '![x](attachments/GEN-12/../config.json)',
      '![x](attachments/GEN-12/shot.svg)',
      '![x](/attachments/GEN-12/shot.png)',
      '![x](https://example.com/attachments/GEN-12/shot.png)',
      '![x](attachments/gen-12/shot.png)',
      '<img data-attachment="attachments/GEN-12/shot.png" src="https://example.com/t.png">',
    ]) {
      expect(html(text), text).not.toContain('<img');
    }
    expect(html('![<b onclick="x()">](attachments/GEN-1/a.png)')).not.toMatch(/<b|onclick="/);
  });

  it('starts headings at h3, keeping their order', () => {
    expect(html('## Why\n\n### Detail')).toBe('<h3>Why</h3>\n<h4>Detail</h4>\n');
    expect(html('# One\n\n###### Six')).toContain('<h6>Six</h6>');
  });

  it('escapes code, and leaves a task written inside code alone', () => {
    const rendered = renderTicketText('```\n- [ ] not a task <b>\n```\n\n- [ ] a task', {
      tasks: true,
    });
    expect(rendered.html).toContain('- [ ] not a task &lt;b&gt;');
    expect(rendered.html.match(/<input/g)).toHaveLength(1);
    expect(rendered.tasks).toHaveLength(1);
  });
});

describe('task boxes', () => {
  const BODY = [
    'Email links.',
    '',
    '## Acceptance criteria',
    '',
    '- [ ] A link signs you in',
    '- [x] It **expires**',
    '  - [ ] after fifteen minutes',
    '',
    '> - [ ] quoted',
    '',
    '1. [X] numbered',
  ].join('\n');

  it('are read-only unless asked for, and each is named by its words', () => {
    const shown = renderTicketText(BODY);
    expect(shown.tasks).toEqual([]);
    expect(shown.html.match(/<input [^>]*disabled/g)).toHaveLength(5);
    expect(shown.html).toContain('aria-label="It expires"');
  });

  it('are found in the text in the order they are drawn', () => {
    const { html: out, tasks } = renderTicketText(BODY, { tasks: true });
    expect(out).not.toContain('disabled');
    expect(out.match(/data-task="(\d)"/g)).toEqual([
      'data-task="0"',
      'data-task="1"',
      'data-task="2"',
      'data-task="3"',
      'data-task="4"',
    ]);
    expect(tasks.map((at) => BODY.slice(at, at + 3))).toEqual(['[ ]', '[x]', '[ ]', '[ ]', '[X]']);
    const third = tasks[2] as number;
    expect(BODY.slice(third)).toMatch(/^\[ \] after fifteen minutes/);
  });

  it('tick and clear one box in the text, and nothing else', () => {
    const { tasks } = renderTicketText(BODY, { tasks: true });
    const ticked = setTask(BODY, tasks[0] as number, true);
    expect(ticked).toBe(BODY.replace('- [ ] A link', '- [x] A link'));
    const cleared = setTask(BODY, tasks[1] as number, false);
    expect(cleared).toBe(BODY.replace('- [x] It', '- [ ] It'));
  });

  it('refuse a box that is no longer where it was', () => {
    expect(setTask('- [ ] a', 3, true)).toBeUndefined();
    expect(setTask('- [ ] a', 2, true)).toBe('- [x] a');
  });

  it('are placed in awkward text: tabs, repeated lines, loose lists, and HTML around them', () => {
    const at = (text: string) => renderTicketText(text, { tasks: true }).tasks;
    expect(at('-\t[ ] tabbed\n- [x] two\n- [ ] two')).toEqual([2, 15, 25]);
    // Two items with the same words are two boxes, each at its own line.
    expect(at('- [ ] two\n- [ ] two')).toEqual([2, 12]);
    expect(at('* [ ] a\n\n  - [ ] b\n\n* [x] c')).toEqual([2, 13, 22]);
    // A box with no words is not a task; one inside raw HTML is shown as text.
    expect(at('- [ ]\n- [ ] x')).toEqual([8]);
    expect(at('<div>\n- [ ] in html\n</div>\n\n- [ ] after')).toEqual([30]);
  });

  it('are never placed in code or HTML that has the same words before them', () => {
    // Regression: each box was looked for as the first place its line appears, so a line in
    // a code example above it took its place, and ticking the box changed the example.
    const at = (text: string) => renderTicketText(text, { tasks: true }).tasks;
    const fenced = '```\n- [ ] Ship it\n```\n\n- [ ] Ship it';
    expect(at(fenced)).toEqual([25]);
    expect(setTask(fenced, 25, true)).toBe('```\n- [ ] Ship it\n```\n\n- [x] Ship it');
    expect(at('    - [ ] Ship it\n\n- [ ] Ship it')).toEqual([21]);
    expect(at('<div>\n- [ ] same\n</div>\n\n- [ ] same')).toEqual([27]);
    // Code inside an item, with the words of the item after it.
    const inside = '- [ ] a\n\n  ```\n  - [ ] b\n  ```\n- [ ] b';
    expect(at(inside)).toEqual([2, 33]);
    // Line endings written as CRLF are counted as the text the page edits has them.
    expect(at('```\r\n- [ ] x\r\n```\r\n\r\n- [ ] x')).toEqual([19]);
  });
});

describe('wikilinks in a note (D-165)', () => {
  const to = (target: string) => ({
    href: `#/brain?note=${encodeURIComponent(target)}`,
    ghost: target === 'Missing',
  });

  it('shows a wikilink as written when the page gives it nowhere to go', () => {
    expect(renderTicketText('See [[Phase 1]].').html).toContain('[[Phase 1]]');
  });

  it('links a wikilink to a place on this page, with its alias and heading', () => {
    const { html } = renderTicketText('[[Phase 1]], [[Phase 2|the next one]], [[Plan#Exit]]', {
      wikilink: to,
    });
    expect(html).toContain('<a href="#/brain?note=Phase%201" class="wikilink">Phase 1</a>');
    expect(html).toContain('class="wikilink">the next one</a>');
    expect(html).toContain('href="#/brain?note=Plan" class="wikilink">Plan › Exit</a>');
    expect(html).not.toContain('target="_blank"');
  });

  it('marks a note that is not there yet', () => {
    expect(renderTicketText('[[Missing]]', { wikilink: to }).html).toContain('wikilink-ghost');
  });

  it('never makes a link that leaves the page, and escapes the words', () => {
    const away = () => ({ href: 'https://evil.example/', ghost: false });
    expect(renderTicketText('[[x]]', { wikilink: away }).html).not.toContain('<a');
    const quoted = () => ({ href: '#/brain?note="><script>', ghost: false });
    const { html } = renderTicketText('[[<b>hi</b>]]', { wikilink: quoted });
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('"><script>');
  });

  it('leaves wikilinks in code alone', () => {
    const { html } = renderTicketText('`[[Phase 1]]`', { wikilink: to });
    expect(html).toContain('<code>[[Phase 1]]</code>');
  });

  it('does not carry the finder into the next render', () => {
    renderTicketText('[[a]]', { wikilink: to });
    expect(renderTicketText('[[a]]').html).not.toContain('<a');
  });
});
