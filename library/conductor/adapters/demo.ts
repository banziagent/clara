/**
 * The `demo` adapter (D8, D-111): the scripted agent behind Demo 1 (`clara demo`). It is an
 * adapter like any other, so the demo runs the real conductor: worktrees, checks, the
 * reviewer, attempts and the board, with an agent that plays a script instead of a model.
 *
 * The agent (`cli/demo-agent.ts`) is a small Node program that ships with Clara. It reads its
 * ticket's script from the demo's template, writes the files prepared there into its
 * worktree, commits them, and works the board through Clara's MCP server, as a real agent
 * does. It prints Clara's own run events, one JSON line each, so its parser only checks them.
 * It costs nothing, needs no key, and calls no model.
 *
 * Only `clara demo` uses it: it is not one of the adapters a board's agents can name, since
 * without the demo's script it has nothing to do.
 */
import { join } from 'node:path';
import { VERSION } from '../../version.js';
import {
  type AgentAdapter,
  type AgentRequest,
  type LineParser,
  type ParserContext,
  RUN_EVENT_TYPES,
  type RunEvent,
  type SpawnSpec,
} from '../adapter.js';
import { clip } from '../call.js';
import { oneLine } from '../summary.js';

export const DEMO_ADAPTER = 'demo';

/** The longest text an event of the agent's keeps. */
const TEXT_CHARS = 20_000;

export interface DemoAdapterOptions {
  /** How to start the scripted agent: Node, and the agent's script. */
  agent: { command: string; args: readonly string[] };
  /** The demo's template: its script (`demo.json`) and the files its agents write. */
  template: string;
  /** Milliseconds between the agent's steps, so a person can watch it work; 0 in a test. */
  pace: number;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
const words = (value: unknown): string => (typeof value === 'string' ? value : '');

/** One line the agent printed as an event, or undefined when it is not one. */
function eventOf(value: unknown, mask: (text: string) => string): RunEvent | undefined {
  if (!isObject(value) || !RUN_EVENT_TYPES.includes(value.type as never)) return undefined;
  const say = (text: unknown) => clip(mask(words(text)), TEXT_CHARS);
  switch (value.type) {
    case 'session':
      return typeof value.id === 'string' && value.id !== ''
        ? {
            type: 'session',
            id: value.id,
            ...(typeof value.model === 'string' && { model: oneLine(value.model, 80) }),
          }
        : undefined;
    case 'text':
      return { type: 'text', text: say(value.text) };
    case 'tool':
      return {
        type: 'tool',
        name: oneLine(words(value.name), 80),
        summary: oneLine(mask(words(value.summary))),
      };
    case 'permission_request':
    case 'permission_denied':
      return {
        type: value.type,
        tool: oneLine(words(value.tool), 80),
        summary: oneLine(mask(words(value.summary))),
      };
    case 'usage':
      return {
        type: 'usage',
        input_tokens: count(value.input_tokens),
        output_tokens: count(value.output_tokens),
        turns: typeof value.turns === 'number' ? count(value.turns) : null,
        cost_usd: typeof value.cost_usd === 'number' ? count(value.cost_usd) : null,
        cumulative: value.cumulative === true,
      };
    case 'result': {
      const stop = value.stop;
      return {
        type: 'result',
        ok: value.ok === true,
        text: say(value.text),
        ...((stop === 'max_turns' || stop === 'max_budget' || stop === 'error') && { stop }),
      };
    }
    case 'error':
      return { type: 'error', message: say(value.message) };
    default:
      return undefined;
  }
}

/**
 * Reads the agent's output: each line is one of Clara's run events as JSON. A line that is
 * not one is shown as the agent's text, so nothing it prints is lost.
 */
export function demoParser(context: ParserContext): LineParser {
  const parse: LineParser = (line) => {
    const trimmed = line.trim();
    if (trimmed === '') return [];
    let value: unknown;
    try {
      value = JSON.parse(trimmed);
    } catch {
      value = undefined;
    }
    const event = eventOf(value, context.mask);
    return [event ?? { type: 'text', text: clip(context.mask(trimmed), TEXT_CHARS) }];
  };
  parse.end = (exitCode, stderr) => {
    // The agent always ends with a result of its own; this is for when it could not.
    if (exitCode === 0) return [];
    const errors = context.mask(stderr.trim()).slice(-600);
    return [
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: `The demo's agent stopped with exit code ${exitCode ?? 'none'}.${errors === '' ? '' : ` ${errors}`}`,
      },
    ];
  };
  return parse;
}

export function demoAdapter(options: DemoAdapterOptions): AgentAdapter {
  const spec = (request: AgentRequest, session: string[]): SpawnSpec => {
    const mcpConfig = join(request.scratch, 'mcp.json');
    return {
      command: options.agent.command,
      args: [
        ...options.agent.args,
        ...session,
        '--mcp-config',
        mcpConfig,
        '--permissions',
        request.permissions,
        '--script',
        options.template,
        '--pace',
        String(options.pace),
      ],
      cwd: request.cwd,
      env: { ...request.env },
      stdin: request.prompt,
      files: [{ path: mcpConfig, content: `${JSON.stringify(request.mcp, null, 2)}\n` }],
    };
  };
  return {
    id: DEMO_ADAPTER,
    title: 'Clara’s scripted demo agent',
    experimental: false,
    capabilities: {
      resume: true,
      stream: true,
      // Its usage is real: no tokens and no spend, since it calls no model.
      usage: true,
      mcp: true,
      approvalBridge: false,
      structuredOutput: false,
      // Started read-only, as a reviewer is, it writes nothing; it never pushes.
      permissions: true,
    },
    async detect() {
      return { installed: true, version: VERSION, signedIn: true };
    },
    start: (request) => spec(request, ['--session', request.session]),
    resume: (request, session) => spec(request, ['--resume', session]),
    parser: demoParser,
  };
}
