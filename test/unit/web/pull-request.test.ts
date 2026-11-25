import { describe, expect, it } from 'vitest';
import type { KnownPullRequest } from '../../../web/client/types.js';
import { pullRequestWords } from '../../../web/components/pull-request.js';

const OPEN: KnownPullRequest = {
  ticket: 'APP-1',
  ref: '41',
  number: 41,
  url: 'https://github.com/acme/app/pull/41',
  state: 'open',
  checks: 'none',
  read: '2026-11-25T10:00:00.000Z',
};

describe("a pull request's words", () => {
  it('says the state, and the checks of an open one', () => {
    expect(pullRequestWords(OPEN)).toBe('Open');
    expect(pullRequestWords({ ...OPEN, checks: 'passing' })).toBe('Open, checks passing');
    expect(pullRequestWords({ ...OPEN, checks: 'pending' })).toBe('Open, checks running');
    expect(pullRequestWords({ ...OPEN, checks: 'failing' })).toBe('Open, checks failing');
    expect(pullRequestWords({ ...OPEN, state: 'merged', checks: 'failing' })).toBe('Merged');
    expect(pullRequestWords({ ...OPEN, state: 'closed' })).toBe('Closed');
  });
});
