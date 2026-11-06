/**
 * Which agent takes a ticket, and with which model (D8, D-103). In order: the agent asked for
 * by name; the ticket's assignee, when it is an agent; the board's router command, when it
 * has one; the first routing rule whose `when` matches the ticket. A ticket assigned to a
 * person is theirs, and is never handed to an agent.
 *
 * The model is the one asked for, else the router's, else that of the first rule that
 * matches the ticket and names the chosen agent, else the profile's, else the agent's own.
 */
import { spawn } from 'node:child_process';
import { fail } from '../errors.js';
import { activeSprintOf, type Board, lookupIn } from '../model/board.js';
import { defaultAgent } from '../model/defaults.js';
import { AGENT_NAME } from '../model/ids.js';
import type { AgentProfile, Route, Ticket } from '../model/types.js';
import { compileQuery, mustParseQuery } from '../query/index.js';
import { isStale } from '../rules/claims.js';
import { isReady } from '../rules/ready.js';
import { definedEnv, signalTree } from './process.js';
import { redact } from './redact.js';

/** How the agent was chosen. */
export type RouteSource = 'given' | 'assignee' | 'router' | 'rule';

export interface RouteChoice {
  /** The agent's name, as in `agent:<name>`. */
  agent: string;
  /** `null` leaves it to the profile, and then to the agent. */
  model: string | null;
  via: RouteSource;
  /** The matching rule's place in `routing`, from 1, when a rule chose the agent. */
  rule?: number;
}

/** What a router command reads on its standard input. */
export interface RouterInput {
  ticket: Pick<Ticket, 'id' | 'title' | 'type' | 'status' | 'priority' | 'labels'> &
    Partial<Pick<Ticket, 'points' | 'sprint' | 'epic' | 'release'>>;
  /** The agents with a profile on the board. */
  agents: string[];
  routing: Route[];
}

/** A router's answer: an agent, or `null` to leave the choice to the routing rules. */
export interface RouterAnswer {
  agent: string | null;
  model: string | null;
}

export interface RouteOptions {
  /** An agent asked for by name, with or without `agent:`. */
  agent?: string;
  /** A model asked for by name. */
  model?: string;
  now: Date;
  /** Asks the board's router command. Given only when it has one that a person trusted. */
  router?: (input: RouterInput) => Promise<RouterAnswer>;
}

/** An agent's name from `claude` or `agent:claude`. */
export function agentName(text: string): string {
  const name = text.startsWith('agent:') ? text.slice('agent:'.length) : text;
  if (!AGENT_NAME.test(name)) {
    throw fail(
      'INVALID_INPUT',
      `"${text}" is not an agent name.`,
      'Name an agent as its profile does, such as claude or agent:claude.',
      { agent: text },
    );
  }
  return name;
}

function routerInput(board: Board, ticket: Ticket): RouterInput {
  const { id, title, type, status, priority, labels, points, sprint, epic, release } = ticket;
  return {
    ticket: { id, title, type, status, priority, labels, points, sprint, epic, release },
    agents: [...board.agents.keys()].sort(),
    routing: board.config.routing.map((route) => ({ ...route })),
  };
}

/** Each rule's test, compiled once. A rule with a `when` that does not parse is refused. */
function ruleTests(board: Board, now: Date): ((ticket: Ticket) => boolean)[] {
  const lookup = lookupIn(board);
  const context = {
    now,
    activeSprint: activeSprintOf(board.sprints.values())?.id,
    key: board.config.key,
    isReady: (ticket: Ticket) => isReady(ticket, lookup),
    isStale: (ticket: Ticket) => isStale(ticket, board.config, now),
  };
  return board.config.routing.map((route, index) => {
    if (route.when === undefined || route.when.trim() === '') return () => true;
    try {
      return compileQuery(mustParseQuery(route.when), context);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw fail(
        'INVALID_QUERY',
        `Routing rule ${index + 1} in config.json has a \`when\` that does not parse. ${message}`,
        'Fix it in .clara/config.json; the query language is described in docs/QUERY.md.',
        { rule: index + 1, when: route.when },
      );
    }
  });
}

/** Chooses the agent and model for a ticket. Refuses with NO_ROUTE when nothing chooses one. */
export async function chooseAgent(
  board: Board,
  ticket: Ticket,
  options: RouteOptions,
): Promise<RouteChoice> {
  const tests = ruleTests(board, options.now);
  const ruleModel = (agent: string): string | null => {
    for (const [index, route] of board.config.routing.entries()) {
      if (route.agent === agent && tests[index]?.(ticket)) return route.model ?? null;
    }
    return null;
  };
  const choose = (agent: string, via: RouteSource, model: string | null): RouteChoice => ({
    agent,
    model: options.model ?? model ?? ruleModel(agent),
    via,
  });

  if (options.agent !== undefined) return choose(agentName(options.agent), 'given', null);

  const assignee = ticket.assignee;
  if (assignee?.startsWith('agent:')) return choose(agentName(assignee), 'assignee', null);
  if (assignee !== undefined) {
    throw fail(
      'CLAIM_HELD',
      `${ticket.id} is assigned to ${assignee}, a person, so no agent takes it.`,
      `Assign it to an agent with \`clara assign ${ticket.id} agent:<name>\`, or unassign it to let the routing rules choose.`,
      { ticket: ticket.id, holder: assignee },
    );
  }

  if (options.router !== undefined) {
    const answer = await options.router(routerInput(board, ticket));
    if (answer.agent !== null) return choose(agentName(answer.agent), 'router', answer.model);
  }

  for (const [index, route] of board.config.routing.entries()) {
    if (tests[index]?.(ticket)) {
      return { ...choose(route.agent, 'rule', route.model ?? null), rule: index + 1 };
    }
  }
  throw fail(
    'NO_ROUTE',
    `No agent is assigned to ${ticket.id}, and no routing rule matches it.`,
    `Assign it with \`clara assign ${ticket.id} agent:claude\`, or add a rule under "routing" in .clara/config.json, such as {"agent": "claude"} for every ticket.`,
    { ticket: ticket.id },
  );
}

/**
 * The other names profiles may use for an adapter: the agent's own command, or its longer name.
 * FORMAT's example names Claude Code's adapter `claude-code`; Clara's id for it is `claude`.
 */
const ADAPTER_ALIASES: Readonly<Record<string, string>> = {
  'claude-code': 'claude',
  agy: 'antigravity',
  'cursor-agent': 'cursor',
  'gemini-cli': 'gemini',
  'copilot-cli': 'copilot',
};

export function adapterId(name: string): string {
  return ADAPTER_ALIASES[name] ?? name;
}

/**
 * The agent's profile from `.clara/agents/<name>.md`. An agent named after an adapter, such as
 * `claude`, needs none and gets the defaults.
 */
export function agentProfile(
  board: Pick<Board, 'agents'>,
  name: string,
  adapters: readonly string[],
): AgentProfile {
  const profile = board.agents.get(name);
  const known = new Set(adapters);
  if (profile !== undefined) {
    const adapter = adapterId(profile.adapter);
    if (!known.has(adapter)) {
      throw fail(
        'NOT_FOUND',
        `The profile of agent:${name} uses the adapter "${profile.adapter}", which Clara does not have.`,
        `Set \`adapter\` in .clara/agents/${name}.md to one of: ${[...known].sort().join(', ')}.`,
        { agent: name, adapter: profile.adapter },
      );
    }
    return { ...profile, adapter };
  }
  const adapter = adapterId(name);
  if (known.has(adapter)) return defaultAgent(name, adapter);
  throw fail(
    'NOT_FOUND',
    `There is no profile for agent:${name}.`,
    `Add .clara/agents/${name}.md with its adapter, or use an agent named after one: ${[...known].sort().join(', ')}.`,
    { agent: name },
  );
}

// ------------------------------------------------------------------------------------------
// The router command
// ------------------------------------------------------------------------------------------

/** How long a router may take before it is stopped and the dispatch refused. */
export const ROUTER_TIMEOUT_MS = 30_000;
/** A router's answer is a line of JSON; anything longer is not one. */
const MAX_ANSWER = 64 * 1024;

export interface RouterCommandOptions {
  /** The main checkout. */
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  timeoutMs?: number;
}

function routerFailed(
  command: string,
  why: string,
  output = '',
  env: Readonly<Record<string, string | undefined>> = {},
): Error {
  // Hidden before the cut, so a secret the cut would split is still found whole.
  const tail = redact(output.trim(), env).slice(-500);
  return fail(
    'ROUTER_FAILED',
    `The router command \`${command}\` ${why}.`,
    'Fix the command under "router" in .clara/config.json, or set it to null to route by the rules alone.',
    tail === '' ? { command } : { command, output: tail },
  );
}

/** Reads a router's printed answer. */
export function parseRouterAnswer(command: string, text: string): RouterAnswer {
  const trimmed = text.trim();
  if (trimmed === '') return { agent: null, model: null };
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    throw routerFailed(command, 'did not print JSON', trimmed);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw routerFailed(command, 'did not print a JSON object', trimmed);
  }
  const { agent = null, model = null } = value as Record<string, unknown>;
  if (agent !== null && typeof agent !== 'string') {
    throw routerFailed(command, 'printed an `agent` that is not text or null', trimmed);
  }
  if (model !== null && (typeof model !== 'string' || model.length < 1 || model.length > 200)) {
    throw routerFailed(
      command,
      'printed a `model` that is not text of 1 to 200 characters',
      trimmed,
    );
  }
  return { agent: agent === null || agent === '' ? null : agent, model };
}

/**
 * The board's router command as a function. It runs in a shell, in a process group of its
 * own, with the input as JSON on its standard input, and is stopped after the timeout.
 */
export function routerCommand(
  command: string,
  options: RouterCommandOptions,
): (input: RouterInput) => Promise<RouterAnswer> {
  return (input) =>
    new Promise((resolve, reject) => {
      const env = definedEnv(options.env);
      const child = spawn(command, {
        cwd: options.cwd,
        env,
        shell: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      let settled = false;
      const settle = (act: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        act();
      };
      const timer = setTimeout(() => {
        signalTree(child.pid, 'SIGKILL');
        settle(() =>
          reject(
            routerFailed(
              command,
              `did not answer within ${Math.round((options.timeoutMs ?? ROUTER_TIMEOUT_MS) / 1000)} s`,
              stderr,
              options.env,
            ),
          ),
        );
      }, options.timeoutMs ?? ROUTER_TIMEOUT_MS);
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
        if (stdout.length > MAX_ANSWER) {
          signalTree(child.pid, 'SIGKILL');
          settle(() => reject(routerFailed(command, 'printed more than an answer')));
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-4000);
      });
      child.on('error', (error) =>
        settle(() => reject(routerFailed(command, `could not start: ${error.message}`))),
      );
      child.on('close', (code) =>
        settle(() => {
          if (code !== 0) {
            reject(
              routerFailed(command, `ended with exit code ${code ?? 'none'}`, stderr, options.env),
            );
            return;
          }
          try {
            resolve(parseRouterAnswer(command, stdout));
          } catch (error) {
            reject(error);
          }
        }),
      );
      // A router that does not read its input still answers; the pipe closing is not an error.
      child.stdin.on('error', () => {});
      child.stdin.end(`${JSON.stringify(input)}\n`);
    });
}
