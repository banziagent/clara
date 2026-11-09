/**
 * OpenCode 2.x (D8): experimental, written from OpenCode's documentation and source and never
 * run against the real CLI. It runs `opencode run --format json` in the worktree, with the run's
 * rules and the prompt on stdin, and reads the JSON lines it prints.
 *
 * - With no rules of its own, OpenCode allows every action, pushing included, so Clara always
 *   gives a run its rules: as inline config in `OPENCODE_CONFIG_CONTENT`, which OpenCode loads
 *   after the repository's config and the person's, and whose last matching rule wins. A rule
 *   that ends a run's config is Clara's.
 *   - `guarded` asks about everything, which a headless run refuses, then allows reading and
 *     searching, edits in the worktree, git's reads and committing, the board's own commands
 *     and Clara's tools; a path outside the worktree is refused. `read-only` allows only
 *     reading, searching, git's reads and Clara's tools. OpenCode has no reviewer of its own,
 *     so `auto` is held as `guarded`. `open` is `--auto`, with this machine's consent.
 *   - Pushing and rewriting history are refused in every profile, `--auto` included.
 *   - Rules in the repository's `opencode.json` for one of OpenCode's agents are added after
 *     these and can widen them, so that file is trusted like the checks before a run (D-112),
 *     with `.opencode/`, whose plugins are programs.
 * - Clara's tools are given the same way, as an MCP server in the inline config.
 * - OpenCode reports tokens and spend for each step, so the run's spend is known; it has no
 *   turn or spend limit Clara can give it, so only the run's time limit binds.
 */
import type {
  AgentAdapter,
  AgentRequest,
  LineParser,
  ParserContext,
  RunEvent,
} from '../adapter.js';
import { probe as runProbe } from '../probe.js';
import {
  type AdapterOptions,
  commandParts,
  count,
  detectVersion,
  failure,
  GIT_ALLOWED,
  GIT_DENIED,
  isObject,
  type Json,
  jsonLine,
  requireConsent,
  saysDenied,
  toolLine,
  wholePrompt,
  words,
} from './common.js';

type Effect = 'allow' | 'deny' | 'ask';
interface Rule {
  action: string;
  resource: string;
  effect: Effect;
}

const rule = (action: string, resource: string, effect: Effect): Rule => ({
  action,
  resource,
  effect,
});

/** A command, with or without arguments, in OpenCode's pattern for one. */
const shell = (prefix: string, effect: Effect): Rule => rule('shell', `${prefix} *`, effect);

/** Git commands that only read. */
const GIT_READS = GIT_ALLOWED.filter(
  (command) => command !== 'git add' && command !== 'git commit',
);

/** Reading, but `.env` files only by asking, as OpenCode's own defaults keep them. */
const READING: Rule[] = [
  rule('read', '*', 'allow'),
  rule('read', '*.env', 'ask'),
  rule('read', '*.env.*', 'ask'),
  rule('read', '*.env.example', 'allow'),
  rule('glob', '*', 'allow'),
  rule('grep', '*', 'allow'),
];

/** The rules of a run, in order: the last one that matches wins. */
export function opencodeRules(request: AgentRequest): Rule[] {
  const rules: Rule[] = [];
  if (request.permissions !== 'open') {
    rules.push(rule('*', '*', 'ask'), ...READING, ...GIT_READS.map((git) => shell(git, 'allow')));
  }
  if (request.permissions === 'guarded' || request.permissions === 'auto') {
    const commands = [...new Set(request.commands.flatMap(commandParts))];
    rules.push(
      rule('edit', '*', 'allow'),
      rule('subagent', '*', 'allow'),
      shell('git add', 'allow'),
      shell('git commit', 'allow'),
      ...commands.map((command) => shell(command, 'allow')),
    );
  }
  if (request.permissions !== 'open') rules.push(rule('external_directory', '*', 'deny'));
  // Clara's own tools, named `<server>_<tool>`. Last, so they win: pushing and the rest, and
  // a git command naming `--output` or a redirection, which write a file no rule looks at.
  rules.push(
    rule('clara_*', '*', 'allow'),
    ...GIT_DENIED.map((git) => shell(git, 'deny')),
    rule('shell', 'git *--output*', 'deny'),
    rule('shell', 'git *>*', 'deny'),
  );
  return rules;
}

/** The inline config of a run: its rules, and Clara's tools. */
export function opencodeConfig(request: AgentRequest): string {
  return JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    permissions: opencodeRules(request),
    mcp: {
      servers: {
        clara: {
          type: 'local',
          command: [request.mcp.command, ...request.mcp.args],
          environment: request.mcp.env,
        },
      },
    },
  });
}

function spawn(
  command: string,
  prefix: readonly string[],
  request: AgentRequest,
  session?: string,
) {
  requireConsent(request);
  const args = [...prefix, 'run', '--standalone', '--format', 'json'];
  if (request.permissions === 'open') args.push('--auto');
  if (request.model !== null) args.push('--model', request.model);
  if (session !== undefined) args.push('--session', session);
  return {
    command,
    args,
    cwd: request.cwd,
    // OpenCode takes its folder from PWD before its own working directory.
    env: { ...request.env, PWD: request.cwd, OPENCODE_CONFIG_CONTENT: opencodeConfig(request) },
    // A session that goes on already has the rules; a new one is given them first.
    stdin: session === undefined ? wholePrompt(request) : request.prompt,
    files: [],
  };
}

/**
 * Reads `--format json`: each line names its session; `text` parts are the assistant's words,
 * `tool_use` parts its tools, and each `step_finish` its tokens and spend. There is no result
 * line: the run ends when the process does.
 */
export function opencodeParser(context: ParserContext): LineParser {
  let session: string | undefined;
  let last = '';
  let lastError: string | undefined;
  const total = { input: 0, output: 0, steps: 0, cost: 0 };

  const named = (message: Json): RunEvent[] => {
    const id = words(message.sessionID);
    if (id === undefined || session !== undefined) return [];
    session = id;
    return [{ type: 'session', id }];
  };

  const step = (part: Json): RunEvent[] => {
    const tokens = isObject(part.tokens) ? part.tokens : {};
    total.input += count(tokens.input);
    total.output += count(tokens.output);
    total.cost += count(part.cost);
    total.steps += 1;
    return [
      {
        type: 'usage',
        input_tokens: total.input,
        output_tokens: total.output,
        turns: total.steps,
        cost_usd: Math.round(total.cost * 1e6) / 1e6,
        cumulative: false,
      },
    ];
  };

  const tool = (part: Json): RunEvent[] => {
    const name = words(part.tool) ?? 'tool';
    const state = isObject(part.state) ? part.state : {};
    const summary = toolLine(name, state.input, context);
    const events: RunEvent[] = [{ type: 'tool', name, summary }];
    const error = words(state.error);
    if (state.status === 'error' && error !== undefined && saysDenied(error)) {
      events.push({ type: 'permission_denied', tool: name, summary });
    }
    return events;
  };

  const parse: LineParser = (line) => {
    const message = jsonLine(line);
    if (message === undefined) return [];
    const events = named(message);
    const part = isObject(message.part) ? message.part : {};
    switch (message.type) {
      case 'text': {
        const text = words(part.text)?.trim();
        if (text !== undefined) {
          last = text;
          events.push({ type: 'text', text });
        }
        break;
      }
      case 'tool_use':
        events.push(...tool(part));
        break;
      case 'step_finish':
        events.push(...step(part));
        break;
      case 'error': {
        const error = isObject(message.error) ? message.error : {};
        const said = words(error.message) ?? words(error.type);
        if (said !== undefined) {
          lastError = context.mask(said).slice(0, 600);
          events.push({ type: 'error', message: lastError });
        }
        break;
      }
      default:
        break;
    }
    return events;
  };
  parse.end = (exitCode, stderr) => {
    if (exitCode === 0) return [{ type: 'result', ok: true, text: last }];
    return [
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: lastError ?? context.mask(failure('OpenCode', exitCode, stderr)),
      },
    ];
  };
  return parse;
}

/** The OpenCode adapter. */
export function opencodeAdapter(options: AdapterOptions = {}): AgentAdapter {
  const command = options.command ?? 'opencode';
  const prefix = [...(options.args ?? [])];
  const probe = options.probe ?? runProbe;
  return {
    id: 'opencode',
    title: 'OpenCode',
    experimental: true,
    capabilities: {
      resume: true,
      stream: true,
      usage: true,
      mcp: true,
      approvalBridge: false,
      structuredOutput: false,
      permissions: true,
    },
    projectFiles: ['opencode.json', 'opencode.jsonc', '.opencode/'],
    detect: (env) => detectVersion(probe, command, prefix, env),
    start: (request) => spawn(command, prefix, request),
    resume: (request, session) => spawn(command, prefix, request, session),
    parser: opencodeParser,
  };
}
