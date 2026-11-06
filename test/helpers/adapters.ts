/**
 * What the tests of the agent adapters share: a request as the conductor builds one, a probe
 * that answers from a table, and a parser fed a stream line by line.
 */
import { join } from 'node:path';
import type {
  AgentRequest,
  LineParser,
  ParserContext,
  RunEvent,
} from '../../library/conductor/adapter.js';
import type { Probe, ProbeResult } from '../../library/conductor/probe.js';
import { redact } from '../../library/conductor/redact.js';

export const RUN = '01J0000000000000000000000A';
export const SESSION = '6f1c2a1e-6b9b-4c55-9a43-0e7f3c5d2b10';
export const WORKTREE = join('/', 'clara-home', 'worktrees', 'app', 'CLA-12');
export const SCRATCH = join('/', 'clara-home', 'runs', RUN);

/** A request for a guarded run of CLA-12, with `change` laid over it. */
export function agentRequest(change: Partial<AgentRequest> = {}): AgentRequest {
  return {
    run: RUN,
    ticket: 'CLA-12',
    cwd: WORKTREE,
    scratch: SCRATCH,
    prompt: 'Work on CLA-12.',
    instructions: '# Working agreement\n\n1. Claim before you start.\n',
    model: null,
    permissions: 'guarded',
    commands: ['npm test', 'npm ci && npm run build'],
    bridge: true,
    limits: { maxTurns: 60, maxBudgetUsd: 5 },
    commitFolders: [
      join('/', 'src', 'app', '.git', 'worktrees', 'CLA-12'),
      join('/', 'src', 'app', '.git', 'objects'),
      join('/', 'src', 'app', '.git', 'refs'),
      join('/', 'src', 'app', '.git', 'logs'),
    ],
    mcp: {
      command: '/usr/local/bin/node',
      args: ['/opt/clara/dist/cli.js', 'mcp'],
      env: { CLARA_ACTOR: 'agent:codex', CLARA_RUN: RUN },
    },
    session: SESSION,
    env: { CLARA_ACTOR: 'agent:codex', CLARA_RUN: RUN, CLARA_TICKET: 'CLA-12' },
    ...change,
  };
}

/** A probe that answers from a table keyed by the whole command line, and remembers what it was asked. */
export function probeTable(answers: Record<string, ProbeResult | undefined>): {
  probe: Probe;
  asked: string[];
} {
  const asked: string[] = [];
  const probe: Probe = async (command, args) => {
    const key = [command, ...args].join(' ');
    asked.push(key);
    return answers[key];
  };
  return { probe, asked };
}

/**
 * Every event `parser` reads from `text`, line by line as the conductor feeds it, then what it
 * says at the end when the agent exited with `exit` (left out when `exit` is undefined).
 */
export function parseAll(
  parser: (context: ParserContext) => LineParser,
  text: string,
  exit?: { code: number | null; stderr?: string },
  cwd = WORKTREE,
): RunEvent[] {
  const read = parser({ cwd, mask: (value) => redact(value) });
  const events = text.split('\n').flatMap((line) => read(line));
  if (exit !== undefined) events.push(...(read.end?.(exit.code, exit.stderr ?? '') ?? []));
  return events;
}
