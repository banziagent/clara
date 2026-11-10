/**
 * OpenAI Codex (D8): experimental, written from Codex's documentation and never run against
 * the real CLI. It runs `codex exec --json` in the worktree, with the prompt on stdin, and
 * reads the JSON lines it prints.
 *
 * - Codex has no documented place for instructions apart from `AGENTS.md`, so the run's rules
 *   go first in the prompt.
 * - Clara's tools are a server given with `-c mcp_servers.clara.*`, which overrides the
 *   configuration for this run alone.
 * - Codex's sandbox is what holds a run to its profile. `guarded` is `workspace-write`: the
 *   agent writes in the worktree and runs any command there, without the network. A worktree's
 *   commits are written to the repository's git folder, outside it, so the folders a commit on
 *   the run's branch needs are added to what it may write (`commitFolders`): its objects, and
 *   the folder of the branch's ref, which it shares only with other runs' `clara/` branches
 *   (landing checks the tip against the commit handed in). Never the other refs, the hooks or
 *   the config; the worktree's git files are checked before Clara runs git there again
 *   (`worktreeChanged`). `read-only` is Codex's read-only sandbox,
 *   `auto` its own reviewer (`--approve-for-me`), and `open` turns the sandbox off.
 * - Codex has no turn or spend limit, and reports no spend: only the run's time limit binds.
 * - It reads `.codex/` in a project it trusts, which can start servers and allow commands, so
 *   the files there are trusted like the checks before a run (D-112).
 */
import type {
  AgentAdapter,
  AgentRequest,
  LineParser,
  ParserContext,
  RunEvent,
} from '../adapter.js';
import { probe as runProbe } from '../probe.js';
import { oneLine, shown, toolSummary } from '../summary.js';
import {
  type AdapterOptions,
  count,
  detectVersion,
  failure,
  isObject,
  type Json,
  jsonLine,
  requireConsent,
  wholePrompt,
  words,
} from './common.js';

/** Codex's sandbox, or the flag that stands for it, for each profile. */
export const CODEX_SANDBOX = {
  guarded: ['--sandbox', 'workspace-write'],
  auto: ['--approve-for-me'],
  open: ['--dangerously-bypass-approvals-and-sandbox'],
  'read-only': ['--sandbox', 'read-only'],
} as const;

/** A value as `-c key=value` reads it: TOML, which a JSON string or array of strings is. */
const toml = (value: string | readonly string[]): string => JSON.stringify(value);

/** Clara's server for this run, as overrides of Codex's configuration. */
function mcpOverrides(request: AgentRequest): string[] {
  const env = Object.entries(request.mcp.env)
    .map(([key, value]) => `${JSON.stringify(key)}=${JSON.stringify(value)}`)
    .join(',');
  return [
    '-c',
    `mcp_servers.clara.command=${toml(request.mcp.command)}`,
    '-c',
    `mcp_servers.clara.args=${toml(request.mcp.args)}`,
    '-c',
    `mcp_servers.clara.env={${env}}`,
  ];
}

/** The flags of `codex exec`, which go before `resume` when it continues a session. */
export function codexArgs(request: AgentRequest): string[] {
  requireConsent(request);
  const args = ['exec', '--json', '-C', request.cwd, ...CODEX_SANDBOX[request.permissions]];
  if (request.permissions === 'guarded' || request.permissions === 'auto') {
    for (const folder of request.commitFolders ?? []) args.push('--add-dir', folder);
  }
  if (request.model !== null) args.push('-m', request.model);
  args.push(...mcpOverrides(request));
  return args;
}

/** `bash -lc 'npm test'` as `npm test`: Codex runs each command through a shell. */
function command(value: unknown): string {
  const text = typeof value === 'string' ? value : Array.isArray(value) ? value.join(' ') : '';
  const shell = /^(?:\S*\/)?(?:ba|z)?sh -lc (['"]?)([\s\S]*)\1$/.exec(text.trim());
  return shell?.[2] ?? text;
}

/** What a person reads about one of Codex's items, or nothing for one that is not a tool. */
function itemTool(
  item: Json,
  context: ParserContext,
): { name: string; summary: string } | undefined {
  const line = (text: string) => oneLine(context.mask(text));
  switch (item.type) {
    case 'command_execution': {
      const [first = ''] = command(item.command).trim().split('\n');
      return { name: 'shell', summary: line(`shell: ${first}`) };
    }
    case 'file_change': {
      const changes = Array.isArray(item.changes) ? item.changes : [];
      const paths = changes.flatMap((change) =>
        isObject(change) && typeof change.path === 'string'
          ? [shown(change.path, context.cwd)]
          : [],
      );
      return { name: 'edit', summary: line(`edit ${paths.join(', ')}`.trim()) };
    }
    case 'mcp_tool_call': {
      const name = `mcp__${String(item.server)}__${String(item.tool)}`;
      return { name, summary: toolSummary(name, item.arguments, context) };
    }
    case 'web_search':
      return { name: 'web_search', summary: line(`web_search ${words(item.query) ?? ''}`.trim()) };
    default:
      return undefined;
  }
}

/**
 * Reads `codex exec --json`: `thread.started` names the session; each tool is an item, shown
 * the first time it is seen; the agent's messages are `agent_message` items; `turn.completed`
 * carries the tokens and ends the call, `turn.failed` ends it with an error.
 */
export function codexParser(context: ParserContext): LineParser {
  const seen = new Set<string>();
  const declined = new Set<string>();
  const tokens = { input: 0, output: 0 };
  let last = '';
  let lastError: string | undefined;
  let ended = false;

  const item = (message: Json): RunEvent[] => {
    const value = isObject(message.item) ? message.item : undefined;
    if (value === undefined) return [];
    const id = typeof value.id === 'string' ? value.id : undefined;
    const events: RunEvent[] = [];
    if (value.type === 'agent_message') {
      const text = words(value.text);
      if (message.type === 'item.completed' && text !== undefined) {
        last = text.trim();
        events.push({ type: 'text', text: last });
      }
      return events;
    }
    if (value.type === 'error') {
      const said = words(value.message);
      if (said !== undefined && message.type === 'item.completed') {
        events.push({ type: 'error', message: oneLine(context.mask(said), 600) });
      }
      return events;
    }
    const tool = itemTool(value, context);
    if (tool === undefined) return events;
    if (id === undefined || !seen.has(id)) {
      if (id !== undefined) seen.add(id);
      events.push({ type: 'tool', ...tool });
    }
    if (value.status === 'declined' && (id === undefined || !declined.has(id))) {
      if (id !== undefined) declined.add(id);
      events.push({ type: 'permission_denied', tool: tool.name, summary: tool.summary });
    }
    return events;
  };

  const parse: LineParser = (line) => {
    const message = jsonLine(line);
    if (message === undefined) return [];
    switch (message.type) {
      case 'thread.started': {
        const id = words(message.thread_id);
        return id === undefined ? [] : [{ type: 'session', id }];
      }
      case 'item.started':
      case 'item.updated':
      case 'item.completed':
        return item(message);
      case 'turn.completed': {
        const usage = isObject(message.usage) ? message.usage : {};
        // Cached input is part of the input Codex reports; reasoning is part of the output.
        tokens.input += count(usage.input_tokens);
        tokens.output += count(usage.output_tokens);
        ended = true;
        return [
          {
            type: 'usage',
            input_tokens: tokens.input,
            output_tokens: tokens.output,
            turns: null,
            cost_usd: null,
            cumulative: false,
          },
          { type: 'result', ok: true, text: last },
        ];
      }
      case 'turn.failed': {
        const error = isObject(message.error) ? words(message.error.message) : undefined;
        ended = true;
        return [
          {
            type: 'result',
            ok: false,
            stop: 'error',
            text: context.mask(error ?? lastError ?? 'Codex reported that the turn failed.'),
          },
        ];
      }
      case 'error': {
        const said = words(message.message);
        if (said === undefined) return [];
        lastError = said;
        return [{ type: 'error', message: oneLine(context.mask(said), 600) }];
      }
      default:
        return [];
    }
  };
  parse.end = (exitCode, stderr) => {
    if (ended) return [];
    if (exitCode === 0) return [{ type: 'result', ok: true, text: last }];
    return [
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: context.mask(lastError ?? failure('Codex', exitCode, stderr)),
      },
    ];
  };
  return parse;
}

/** The Codex adapter. */
export function codexAdapter(options: AdapterOptions = {}): AgentAdapter {
  const command = options.command ?? 'codex';
  const prefix = [...(options.args ?? [])];
  const probe = options.probe ?? runProbe;
  return {
    id: 'codex',
    title: 'Codex',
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
    projectFiles: ['.codex/'],
    detect: (env) => detectVersion(probe, command, prefix, env),
    start: (request) => ({
      command,
      args: [...prefix, ...codexArgs(request), '-'],
      cwd: request.cwd,
      env: { ...request.env },
      stdin: wholePrompt(request),
      files: [],
    }),
    resume: (request, session) => ({
      command,
      args: [...prefix, ...codexArgs(request), 'resume', session, '-'],
      cwd: request.cwd,
      env: { ...request.env },
      stdin: request.prompt,
      files: [],
    }),
    parser: codexParser,
  };
}
