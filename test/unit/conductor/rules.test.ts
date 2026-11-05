import { describe, expect, it } from 'vitest';
import { claudeAdapter } from '../../../library/conductor/adapters/claude.js';
import { customAdapter } from '../../../library/conductor/adapters/custom.js';
import { runEnding, runRules } from '../../../library/conductor/dispatch.js';

describe('runEnding', () => {
  it('tells each agent to end the way Clara can read', () => {
    expect(runEnding(claudeAdapter())).toBe('tools');
    expect(runEnding(customAdapter())).toBe('exit');
    const noTools = claudeAdapter();
    expect(
      runEnding({
        ...noTools,
        id: 'gemini',
        capabilities: { ...noTools.capabilities, mcp: false },
      }),
    ).toBe('message');
  });
});

describe('runRules', () => {
  it('names the tools only for an agent that has them', () => {
    const tools = runRules('APP-1', 'clara/APP-1', 'tools');
    expect(tools).toContain('`clara_block`');
    const message = runRules('APP-1', 'clara/APP-1', 'message');
    expect(message).not.toContain('clara_');
    expect(message).toContain('end with one clear question or reason as your last message');
    expect(message).not.toContain('exit');
    const exit = runRules('APP-1', 'clara/APP-1', 'exit');
    expect(exit).not.toContain('clara_');
    expect(exit).toContain('exit with a nonzero code');
  });
});
