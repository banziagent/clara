/**
 * The pull request's body, made from ticket text that agents and strangers wrote (D15): it says
 * what was done, the criteria and the checks, and can neither notify anyone nor close an issue.
 */
import { describe, expect, it } from 'vitest';
import { defuse, pullRequestBody } from '../../../library/conductor/land.js';
import type { TicketReview } from '../../../library/ops/context.js';
import { idsClosed } from '../../../library/rules/sync.js';

const ZWSP = '​';

/** GitHub's own patterns, near enough: a mention, and a keyword that closes an issue. */
const MENTION = /(?<![\w.+-])@[A-Za-z0-9]/;
const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?[ \t]+(?:[\w.-]+\/[\w.-]+)?#\d/i;

describe('defuse', () => {
  it('stops mentions, and keeps email addresses as they are', () => {
    expect(defuse('Ask @octocat or @acme/security.')).toBe(
      `Ask @${ZWSP}octocat or @${ZWSP}acme/security.`,
    );
    expect(defuse('(@ada) and @ the end')).toBe(`(@${ZWSP}ada) and @ the end`);
    expect(defuse('Write to ada@example.com or a.b+c@example.org.')).toBe(
      'Write to ada@example.com or a.b+c@example.org.',
    );
  });

  it('stops every keyword that would close an issue when the pull request merges', () => {
    const closing = [
      'fixes #12',
      'Fixed #1',
      'fix #1',
      'Closes: #3',
      'close #3',
      'closed #3',
      'resolves acme/app#4',
      'Resolved #9',
      'fixes https://github.com/acme/app/issues/5',
    ];
    for (const text of closing) {
      const safe = defuse(text);
      expect(safe, text).not.toMatch(CLOSING);
      expect(safe, text).not.toMatch(/\b(?:fix|fixes|close|resolves?)[ \t:]+https/i);
      expect(safe.replaceAll(ZWSP, ''), text).toBe(text);
    }
    // Words that close nothing are left alone.
    expect(defuse('It fixes the bug in #12 and the prefix #3.')).toBe(
      'It fixes the bug in #12 and the prefix #3.',
    );
  });

  it("stops every keyword sync would read as closing another of the board's tickets", () => {
    const closing = [
      'Follow-up that fixes APP-3 edge case',
      'closes: APP-3',
      'Resolved APP-3',
      'it_fixes APP-3',
      'fixes\nAPP-3',
      'see (fixed  APP-3)',
    ];
    for (const text of closing) {
      const safe = defuse(text);
      expect(idsClosed(safe, 'APP'), text).toEqual([]);
      expect(safe.replaceAll(ZWSP, ''), text).toBe(text);
    }
    expect(idsClosed(closing[0] as string, 'APP')).toEqual(['APP-3']);
    expect(defuse('Fix the APP-3 crash, after APP-2')).toBe('Fix the APP-3 crash, after APP-2');
  });
});

const REVIEW: TicketReview = {
  ticket: {
    id: 'APP-1',
    title: 'Sign in with @octocat',
    type: 'feature',
    status: 'done',
    priority: 'medium',
    labels: [],
    depends_on: [],
    assignee: 'agent:claude',
    created: '2026-11-16T09:00:00Z',
    updated: '2026-11-16T09:00:00Z',
  } as unknown as TicketReview['ticket'],
  description: '',
  criteria: [
    { text: 'Links expire', done: true },
    { text: 'Fixes #4 too', done: false },
  ],
  reviews: [],
};

describe('pullRequestBody', () => {
  it('says what was done, the criteria and the checks, each defused', () => {
    const body = pullRequestBody(
      {
        ...REVIEW,
        handed_in: {
          ts: '2026-11-16T09:00:00Z',
          actor: 'agent:claude',
          summary: 'Done; closes #2.',
          commit: 'c0ffee'.padEnd(40, '0'),
        },
        checks: {
          ts: '2026-11-16T09:00:00Z',
          actor: 'agent:claude',
          commit: 'c0ffee'.padEnd(40, '0'),
          passed: false,
          missing: ['lint'],
          results: [
            { name: 'test', passed: true, exit_code: 0, duration_ms: 4200, tail: '' },
            { name: 'e2e', passed: false, exit_code: 1, duration_ms: 61_000, tail: 'x' },
          ],
        },
      },
      'ada-lovelace',
    );
    expect(body).toBe(
      [
        `Done; closes${ZWSP} #2.`,
        '',
        `**Ticket:** APP-1 · Sign in with @${ZWSP}octocat`,
        '',
        '### Acceptance criteria',
        '',
        '- [x] Links expire',
        `- [ ] Fixes${ZWSP} #4 too`,
        '',
        '### Checks',
        '',
        '1 of 2 failed on `c0ffee000000`, and lint did not run:',
        '',
        '- ✓ test (4.2 s)',
        '- ✗ e2e (61 s)',
        '',
        '---',
        'Handed in by agent:claude; approved by ada-lovelace, and opened by Clara.',
        '',
      ].join('\n'),
    );
    expect(body).not.toMatch(MENTION);
    expect(body).not.toMatch(CLOSING);
  });

  it('folds the description away, cut when it is long, and says all passed when they did', () => {
    const body = pullRequestBody(
      {
        ...REVIEW,
        criteria: [],
        description: `Ping @someone. ${'x'.repeat(7000)}`,
        checks: {
          ts: '2026-11-16T09:00:00Z',
          actor: 'agent:claude',
          commit: 'f'.repeat(40),
          passed: true,
          missing: [],
          results: [{ name: 'test', passed: true, exit_code: 0, duration_ms: 900, tail: '' }],
        },
      },
      'ada-lovelace',
    );
    expect(body.startsWith('**Ticket:** APP-1')).toBe(true);
    expect(body).toContain('All 1 passed on `ffffffffffff`:');
    expect(body).not.toContain('### Acceptance criteria');
    expect(body).toContain('<details><summary>Description</summary>');
    expect(body).toContain(`Ping @${ZWSP}someone.`);
    expect(body).toContain('\n\n[…]\n');
    expect(body.length).toBeLessThan(6_400);
    expect(body).toContain('\n---\nApproved by ada-lovelace, and opened by Clara.\n');
  });
});
