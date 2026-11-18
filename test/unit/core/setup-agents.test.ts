import { describe, expect, it } from 'vitest';
import { SETUP_AGENT_INFO, SETUP_AGENTS, setupCommand } from '../../../library/setup.js';

describe('the agents clara setup knows', () => {
  it('names every agent, and says only Claude Code was tried against the real CLI', () => {
    expect(Object.keys(SETUP_AGENT_INFO).sort()).toEqual([...SETUP_AGENTS].sort());
    const tried = SETUP_AGENTS.filter((agent) => SETUP_AGENT_INFO[agent].tried);
    expect(tried).toEqual(['claude']);
    for (const agent of SETUP_AGENTS) expect(SETUP_AGENT_INFO[agent].name).not.toBe('');
  });

  it('gives the command a person types in the repository', () => {
    expect(setupCommand('claude')).toBe('npx clara-ipm setup claude');
    expect(setupCommand('copilot')).toBe('npx clara-ipm setup copilot');
  });
});
