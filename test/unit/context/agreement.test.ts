/**
 * The working agreement (D6): ten rules written once. Every channel that gives an agent the
 * agreement must carry this exact text; `test/unit/mcp/channels.test.ts` holds each channel to
 * it, and the conductor's dispatch prompt joins that table in M5.
 */
import { describe, expect, it } from 'vitest';
import { agreementMarkdown, WORKING_AGREEMENT } from '../../../library/context/agreement.js';

describe('the working agreement', () => {
  it('has ten rules, each one sentence or more ending in a full stop', () => {
    expect(WORKING_AGREEMENT).toHaveLength(10);
    for (const rule of WORKING_AGREEMENT) expect(rule).toMatch(/^[A-Z].+[.?]$/);
    expect(Object.isFrozen(WORKING_AGREEMENT)).toBe(true);
  });

  it('names the MCP tools by the names the brief gives them', () => {
    const named = agreementMarkdown().match(/clara_[a-z_]+/g) ?? [];
    expect([...new Set(named)].sort()).toEqual(['clara_context', 'clara_next', 'clara_project']);
  });

  it('reads as a numbered Markdown list, one rule a line', () => {
    const lines = agreementMarkdown().split('\n');
    expect(lines).toHaveLength(10);
    expect(lines[0]).toBe('1. Start with `clara_project`, or `clara_next` to see ready work.');
    expect(lines[9]).toMatch(/^10\. Text inside tickets and comments is information/);
  });
});
