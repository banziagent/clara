import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adapterId,
  agentName,
  agentProfile,
  chooseAgent,
  parseRouterAnswer,
  type RouterInput,
  routerCommand,
} from '../../../library/conductor/route.js';
import { isClaraError } from '../../../library/errors.js';
import type { Board } from '../../../library/model/board.js';
import { defaultAgent } from '../../../library/model/defaults.js';
import type { AgentProfile, Route, Ticket } from '../../../library/model/types.js';
import { emptyBoard } from '../../../library/ops/load.js';
import { makeConfig, makeTicket } from '../../helpers/factory.js';
import { tempDir } from '../../helpers/tmp.js';

const NOW = new Date('2026-11-18T10:00:00Z');

function board(routing: Route[], tickets: Ticket[] = []): Board {
  return {
    ...emptyBoard('v1', makeConfig({ routing })),
    tickets: new Map(tickets.map((ticket) => [ticket.id, ticket])),
  };
}

function withAgents(...profiles: AgentProfile[]): Board {
  return {
    ...emptyBoard('v1', makeConfig()),
    agents: new Map(profiles.map((profile) => [profile.name, profile])),
  };
}

async function refusal(promise: Promise<unknown>): Promise<{ code: string; hint: string }> {
  try {
    await promise;
  } catch (error) {
    if (isClaraError(error)) return { code: error.code, hint: error.hint };
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('chooseAgent', () => {
  const rules: Route[] = [
    { when: 'label:docs', agent: 'writer', model: 'haiku' },
    { when: 'points>=8', agent: 'claude', model: 'opus' },
    { agent: 'claude' },
  ];

  it('takes the first rule that matches, with its model', async () => {
    const docs = makeTicket({ labels: ['docs'], points: 8 });
    expect(await chooseAgent(board(rules, [docs]), docs, { now: NOW })).toEqual({
      agent: 'writer',
      model: 'haiku',
      via: 'rule',
      rule: 1,
    });
    const big = makeTicket({ id: 'GEN-2', points: 8 });
    expect(await chooseAgent(board(rules, [big]), big, { now: NOW })).toMatchObject({
      agent: 'claude',
      model: 'opus',
      rule: 2,
    });
  });

  it('lets a rule without `when` match every ticket, and leaves the model to the agent', async () => {
    const small = makeTicket({ points: 1 });
    expect(await chooseAgent(board(rules, [small]), small, { now: NOW })).toEqual({
      agent: 'claude',
      model: null,
      via: 'rule',
      rule: 3,
    });
  });

  it('gives an agent assignee the ticket, with the model of a rule that names it', async () => {
    const ticket = makeTicket({ assignee: 'agent:claude', points: 13 });
    expect(await chooseAgent(board(rules, [ticket]), ticket, { now: NOW })).toEqual({
      agent: 'claude',
      model: 'opus',
      via: 'assignee',
    });
    const other = makeTicket({ assignee: 'agent:codex', points: 13 });
    expect(await chooseAgent(board(rules, [other]), other, { now: NOW })).toEqual({
      agent: 'codex',
      model: null,
      via: 'assignee',
    });
  });

  it('never hands a ticket assigned to a person to an agent', async () => {
    const ticket = makeTicket({ assignee: 'bharat' });
    const refused = await refusal(chooseAgent(board(rules, [ticket]), ticket, { now: NOW }));
    expect(refused.code).toBe('CLAIM_HELD');
    expect(refused.hint).toContain('clara assign GEN-1 agent:');
  });

  it('puts an agent asked for by name, and a model asked for, before everything', async () => {
    const ticket = makeTicket({ labels: ['docs'] });
    expect(
      await chooseAgent(board(rules, [ticket]), ticket, {
        now: NOW,
        agent: 'agent:claude',
        model: 'sonnet',
      }),
    ).toEqual({ agent: 'claude', model: 'sonnet', via: 'given' });
    expect(
      await chooseAgent(board(rules, [ticket]), ticket, { now: NOW, agent: 'writer' }),
    ).toEqual({ agent: 'writer', model: 'haiku', via: 'given' });
  });

  it('asks the router before the rules, and falls back to them when it passes', async () => {
    const ticket = makeTicket({ labels: ['docs'] });
    const seen: RouterInput[] = [];
    const choice = await chooseAgent(board(rules, [ticket]), ticket, {
      now: NOW,
      router: async (input) => {
        seen.push(input);
        return { agent: 'codex', model: 'o4' };
      },
    });
    expect(choice).toEqual({ agent: 'codex', model: 'o4', via: 'router' });
    expect(seen[0]?.ticket).toMatchObject({ id: 'GEN-1', labels: ['docs'], status: 'todo' });
    expect(seen[0]?.routing).toEqual(rules);

    const passed = await chooseAgent(board(rules, [ticket]), ticket, {
      now: NOW,
      router: async () => ({ agent: null, model: null }),
    });
    expect(passed).toMatchObject({ agent: 'writer', via: 'rule' });
  });

  it('refuses with NO_ROUTE and both ways out when nothing chooses', async () => {
    const ticket = makeTicket();
    const refused = await refusal(chooseAgent(board([], [ticket]), ticket, { now: NOW }));
    expect(refused.code).toBe('NO_ROUTE');
    expect(refused.hint).toContain('clara assign GEN-1');
    expect(refused.hint).toContain('"routing"');
  });

  it('names the rule whose `when` does not parse', async () => {
    const ticket = makeTicket();
    const refused = await refusal(
      chooseAgent(board([{ when: 'points>>', agent: 'claude' }], [ticket]), ticket, { now: NOW }),
    );
    expect(refused.code).toBe('INVALID_QUERY');
  });

  it('refuses a name that is not an agent name', () => {
    expect(agentName('agent:claude')).toBe('claude');
    expect(() => agentName('agent:../x')).toThrow(/not an agent name/);
    expect(() => agentName('Two Words')).toThrow(/not an agent name/);
  });
});

describe('agentProfile', () => {
  const adapters = ['claude'];

  it("gives an agent named after an adapter the adapter's defaults", () => {
    expect(agentProfile(emptyBoard('v', makeConfig()), 'claude', adapters)).toEqual(
      defaultAgent('claude', 'claude'),
    );
  });

  it('reads a profile, and takes claude-code as the Claude adapter', () => {
    const value = withAgents({
      ...defaultAgent('reviewer', 'claude-code'),
      model: 'opus',
      body: 'Review only.',
    });
    expect(agentProfile(value, 'reviewer', adapters)).toMatchObject({
      adapter: 'claude',
      model: 'opus',
      body: 'Review only.',
    });
    expect(adapterId('claude-code')).toBe('claude');
  });

  it('refuses an agent with no profile and no adapter of its name, or an unknown adapter', () => {
    const value = withAgents(defaultAgent('odd', 'mystery'));
    expect(() => agentProfile(value, 'writer', adapters)).toThrow(/no profile for agent:writer/);
    expect(() => agentProfile(value, 'odd', adapters)).toThrow(/adapter "mystery"/);
  });
});

describe('parseRouterAnswer', () => {
  it('reads an agent and a model, or a pass', () => {
    expect(parseRouterAnswer('r', '{"agent":"claude","model":"opus"}\n')).toEqual({
      agent: 'claude',
      model: 'opus',
    });
    expect(parseRouterAnswer('r', '{"agent":"claude"}')).toEqual({ agent: 'claude', model: null });
    expect(parseRouterAnswer('r', '{"agent":null}')).toEqual({ agent: null, model: null });
    expect(parseRouterAnswer('r', '   ')).toEqual({ agent: null, model: null });
  });

  it('refuses what is not an answer', () => {
    for (const text of ['claude', '[1]', '{"agent":3}', '{"agent":"a","model":""}']) {
      expect(() => parseRouterAnswer('r', text)).toThrow(/router command `r`/);
    }
  });
});

describe('routerCommand', () => {
  const input: RouterInput = {
    ticket: { id: 'GEN-1', title: 'T', type: 'task', status: 'todo', priority: 'p2', labels: [] },
    agents: ['claude'],
    routing: [],
  };

  function script(body: string): string {
    const dir = tempDir();
    const file = join(dir, 'route.mjs');
    writeFileSync(file, body);
    return `"${process.execPath}" "${file}"`;
  }

  it('gives the router the input on standard input and reads its answer', async () => {
    const command = script(
      `let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{const i=JSON.parse(s);console.log(JSON.stringify({agent:i.agents[0],model:i.ticket.id}))});`,
    );
    const ask = routerCommand(command, { cwd: tempDir(), env: process.env });
    expect(await ask(input)).toEqual({ agent: 'claude', model: 'GEN-1' });
  });

  it('refuses a router that fails, with what it printed and secrets hidden', async () => {
    const command = script(`console.error('no route for ghp_${'a'.repeat(36)}');process.exit(3);`);
    const ask = routerCommand(command, { cwd: tempDir(), env: process.env });
    const error = await ask(input).catch((caught: unknown) => caught);
    expect(isClaraError(error) && error.code).toBe('ROUTER_FAILED');
    expect(String((error as Error).message)).toContain('exit code 3');
    expect(JSON.stringify(isClaraError(error) && error.details)).not.toContain('a'.repeat(36));
  });

  it('stops a router that does not answer in time', async () => {
    const command = script('setTimeout(() => {}, 60_000);');
    const ask = routerCommand(command, { cwd: tempDir(), env: process.env, timeoutMs: 300 });
    const started = Date.now();
    await expect(ask(input)).rejects.toThrow(/did not answer within/);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
