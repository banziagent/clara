/**
 * The MCP server a plan run starts (D-120): it offers the tools that read, and
 * `clara_plan_propose`, whatever the planner's own controls would let it call. A planner
 * proposes; it changes nothing on the board.
 */
import { describe, expect, it } from 'vitest';
import { ASK_RUN_TOOLS, PLAN_RUN_TOOLS } from '../../../mcp/server.js';
import { TOOLS } from '../../../mcp/tools.js';
import { AGENT, testBoard } from '../../helpers/board.js';
import { call, httpClient } from '../../helpers/mcp.js';

const PLAN_RUN = '01J9ZK3V0QF3M7S9W2X4Y6Z8A0';

describe('a plan run’s MCP server', () => {
  it('offers the tools that read, and the one that proposes a plan', async () => {
    const board = testBoard();
    await board.create('Sign in with an email link');
    const mcp = await httpClient({
      session: () => board.session,
      actor: AGENT,
      planRun: PLAN_RUN,
      client: 'claude-code',
    });
    const tools = (await mcp.client.listTools()).tools;
    const names = tools.map((tool) => tool.name).sort();
    expect(names).toEqual([...PLAN_RUN_TOOLS].sort());
    expect(names).toContain('clara_plan_propose');
    expect(names).toContain('clara_get');
    for (const writer of [
      'clara_create',
      'clara_update',
      'clara_claim',
      'clara_brain',
      'clara_schedule',
    ]) {
      expect(names, writer).not.toContain(writer);
    }
    for (const tool of tools) {
      if (tool.name === 'clara_plan_propose') continue;
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
    }
    expect(names.length).toBeLessThan(TOOLS.length);

    // A write it was not offered is not there to call.
    await expect(
      mcp.client.callTool({ name: 'clara_create', arguments: { title: 'Sneak a ticket in' } }),
    ).rejects.toThrow('Tool clara_create not found');
    expect((await board.board()).tickets.size).toBe(1);

    const proposed = await call(mcp.client, 'clara_plan_propose', {
      summary: 'Sign-in first.',
      stories: [{ ref: 'S1', title: 'Expire sign-in links', depends_on: ['GEN-1'], points: 1 }],
    });
    expect(proposed.isError, proposed.text).toBe(false);
    expect(proposed.text).toMatch(/^Proposed plan [0-9A-Z]{26}: 0 epics, 1 story\./);
    expect(proposed.text).toContain('beside the idea in the web app; do not create its tickets');
    expect((await board.board()).tickets.size).toBe(1);
    await mcp.close();
  });

  it('offers only the tools that read to a run that answers a question', async () => {
    const board = testBoard();
    await board.create('Sign in with an email link');
    const mcp = await httpClient({
      session: () => board.session,
      actor: AGENT,
      planRun: PLAN_RUN,
      planPurpose: 'ask',
      client: 'claude-code',
    });
    const tools = (await mcp.client.listTools()).tools;
    expect(tools.map((tool) => tool.name).sort()).toEqual([...ASK_RUN_TOOLS].sort());
    expect(ASK_RUN_TOOLS).toContain('clara_get');
    for (const tool of tools) expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
    // It answers; it proposes nothing, not even a plan.
    await expect(
      mcp.client.callTool({
        name: 'clara_plan_propose',
        arguments: { summary: 'Sneak a plan in.', stories: [{ ref: 'S1', title: 'Do it' }] },
      }),
    ).rejects.toThrow('Tool clara_plan_propose not found');
    await mcp.close();
  });
});
