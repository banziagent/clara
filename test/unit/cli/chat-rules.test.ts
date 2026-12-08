import { describe, expect, it } from 'vitest';
import { chatRules } from '../../../cli/chat.js';

describe('the chat rules', () => {
  it("open the pull request into the board's base branch, not the repository's default", () => {
    const rules = chatRules('APP-1', 'clara/APP-1-sign-in', 'develop');
    expect(rules).toContain('gh pr create --base develop');
    expect(rules).toContain('never push to `develop`');
  });

  it('name the same base branch whichever tools the chat has', () => {
    expect(chatRules('APP-1', undefined, 'release/2', 'cli')).toContain(
      'gh pr create --base release/2',
    );
  });
});
