/**
 * What `clara agents` shows (D8): the agent programs Clara can start and whether each is on
 * this machine, and the agents this board names, each with what would stop it from starting.
 *
 * It runs only the adapters' own probes (such as `claude --version`), and for a custom agent
 * it only looks for its program on PATH: a board's command is never run to find out.
 */
import type { Board } from '../model/board.js';
import { defaultAgent } from '../model/defaults.js';
import type { PermissionProfile, Runtime } from '../model/types.js';
import type { AgentAdapter, Capabilities, Detection } from './adapter.js';
import { adapterId } from './route.js';
import { CUSTOM_ADAPTER } from './trust.js';

export interface AdapterReport {
  id: string;
  title: string;
  experimental: boolean;
  capabilities: Capabilities;
  /** What its probe found; `null` for an adapter whose program each profile names. */
  detection: Detection | null;
}

/** Where the board names an agent. */
export type AgentSource = 'profile' | 'routing' | 'assignee' | 'reviewer';

export interface AgentReport {
  /** As in `agent:<name>`. */
  name: string;
  /** The adapter's id, an alias resolved, or as written when Clara has no such adapter. */
  adapter: string;
  /** Whether `.clara/agents/<name>.md` exists. Without one, the adapter's defaults apply. */
  profile: boolean;
  from: AgentSource[];
  model: string | null;
  permissions: PermissionProfile;
  runtime: Runtime;
  max_parallel: number;
  /** A custom agent's command template. */
  command?: string;
  /** Whether its program is on this machine, as far as Clara can tell without starting it. */
  installed: boolean;
  version?: string;
  signedIn?: boolean;
  /** Why it cannot start here; absent when nothing Clara can see stops it. */
  problem?: string;
}

export interface AgentsReport {
  adapters: AdapterReport[];
  agents: AgentReport[];
}

/** Every agent the board names: profiles, routing rules, assignees and the reviewer. */
function namedAgents(
  board: Pick<Board, 'agents' | 'config' | 'tickets'>,
): Map<string, AgentSource[]> {
  const named = new Map<string, AgentSource[]>();
  const add = (name: string, from: AgentSource) => {
    const sources = named.get(name) ?? [];
    if (!sources.includes(from)) sources.push(from);
    named.set(name, sources);
  };
  for (const name of board.agents.keys()) add(name, 'profile');
  for (const route of board.config.routing) add(route.agent, 'routing');
  for (const ticket of board.tickets.values()) {
    if (ticket.assignee?.startsWith('agent:'))
      add(ticket.assignee.slice('agent:'.length), 'assignee');
  }
  if (board.config.review.reviewer !== null) add(board.config.review.reviewer, 'reviewer');
  return named;
}

/**
 * Why the program an adapter's probe looked for cannot run an agent here: it is not on this
 * machine, or it is not signed in. `undefined` when nothing the probe found stops it.
 */
export function unavailable(
  adapter: Pick<AgentAdapter, 'id' | 'title'>,
  detection: Detection,
): string | undefined {
  if (!detection.installed) {
    return adapter.id === CUSTOM_ADAPTER
      ? 'Its command’s program is not on PATH here.'
      : `${adapter.title} is not installed here.`;
  }
  if (detection.signedIn === false) return `${adapter.title} is not signed in here.`;
  return undefined;
}

/** Why an agent cannot start here, as a person would read it; `undefined` when nothing stops it. */
function problemOf(
  agent: Omit<AgentReport, 'problem'>,
  adapter: AgentAdapter | undefined,
): string | undefined {
  if (adapter === undefined) {
    return agent.profile
      ? `Its profile uses the adapter "${agent.adapter}", which Clara does not have.`
      : `It has no profile. Add .clara/agents/${agent.name}.md with its adapter.`;
  }
  if (agent.permissions === 'open') {
    return 'It uses the open profile, which this version of Clara does not start.';
  }
  const unusable = adapter.problem?.(agent.command === undefined ? {} : { command: agent.command });
  if (unusable !== undefined) return unusable;
  return unavailable(adapter, agent);
}

/**
 * Finds the adapters' programs and reports every agent the board names. Each adapter's probe
 * runs once, and a custom agent's program is looked for on PATH, all at the same time.
 */
export async function agentsReport(
  board: Pick<Board, 'agents' | 'config' | 'tickets'>,
  adapters: readonly AgentAdapter[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<AgentsReport> {
  const byId = new Map(adapters.map((adapter) => [adapter.id, adapter]));
  const detections = new Map(
    await Promise.all(
      adapters
        .filter((adapter) => adapter.id !== CUSTOM_ADAPTER)
        .map(async (adapter) => [adapter.id, await adapter.detect(env)] as const),
    ),
  );

  const agents = await Promise.all(
    [...namedAgents(board)].map(async ([name, from]): Promise<AgentReport> => {
      const written = board.agents.get(name);
      const adapter = adapterId(written?.adapter ?? name);
      // An agent with no profile is one named after an adapter, with its defaults (D8). A
      // custom agent always needs one, for its command.
      const found =
        written !== undefined || adapter !== CUSTOM_ADAPTER ? byId.get(adapter) : undefined;
      const profile = written ?? defaultAgent(name, adapter);
      const command = profile.command === undefined ? {} : { command: profile.command };
      const detection: Detection =
        found === undefined
          ? { installed: false }
          : found.id === CUSTOM_ADAPTER
            ? await found.detect(env, command)
            : (detections.get(found.id) ?? { installed: false });
      const report: Omit<AgentReport, 'problem'> = {
        name,
        adapter,
        profile: written !== undefined,
        from,
        model: profile.model,
        permissions: profile.permissions,
        runtime: profile.runtime,
        max_parallel: profile.max_parallel,
        ...command,
        ...detection,
      };
      const problem = problemOf(report, found);
      return { ...report, ...(problem !== undefined && { problem }) };
    }),
  );
  agents.sort((a, b) => a.name.localeCompare(b.name));

  return {
    adapters: adapters.map((adapter) => ({
      id: adapter.id,
      title: adapter.title,
      experimental: adapter.experimental,
      capabilities: { ...adapter.capabilities },
      detection: detections.get(adapter.id) ?? null,
    })),
    agents,
  };
}
