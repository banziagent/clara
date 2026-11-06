/**
 * Cursor CLI (D8): experimental, written from Cursor's documentation and never run against the
 * real CLI. It runs `cursor-agent -p --output-format stream-json` in the worktree and reads the
 * JSON lines it prints.
 *
 * - Cursor takes a prompt only as an argument, so the run's rules and the ticket are written to
 *   a file in the session's scratch folder, and the argument points the agent at it. A long
 *   ticket stays off the command line, where anyone on the machine can read it.
 * - The command is `cursor-agent`, which Cursor keeps as an alias of `agent`: a program named
 *   `agent` on someone's path is not always Cursor's.
 * - A profile is held by Cursor's own controls. `guarded` runs with its sandbox on, which keeps
 *   writes in the worktree and, as Cursor documents it, commands off the network; the folders a
 *   commit on the run's branch needs are added with `--add-dir`, as for Codex. Cursor has no
 *   reviewer of its own, so `auto` is held as `guarded`. `read-only` is its `ask` mode. `open`
 *   is `--force`, with this machine's consent.
 * - Cursor takes allow and deny rules only from files, in the repository or the person's home,
 *   and Clara writes to neither: so pushing is not refused by a rule of Clara's here, and a
 *   guarded run is kept from it by the sandbox alone.
 * - Cursor takes MCP servers only from those files too, so a run has no Clara tools. Clara never
 *   passes `--approve-mcps`, which would start the repository's servers without asking.
 * - `--trust` skips Cursor's question about the workspace, which a headless run cannot answer;
 *   Clara asks it instead: `.cursor/` holds rules, allowed commands and MCP servers, so the
 *   files there are trusted like the checks before a run (D-112).
 * - Cursor documents no turn or spend limit and no spend: only the run's time limit binds.
 *   Whether a headless run continues a chat is not documented, so it is started again.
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
  detectVersion,
  failure,
  isObject,
  type Json,
  jsonLine,
  pointer,
  promptPath,
  requireConsent,
  saysDenied,
  toolLine,
  wholePrompt,
  words,
} from './common.js';

/** Cursor's flags for each profile. */
export const CURSOR_MODES = {
  guarded: ['--sandbox', 'enabled'],
  // Cursor has no reviewer of its own to decide; Clara gives it no more than guarded.
  auto: ['--sandbox', 'enabled'],
  open: ['--force'],
  'read-only': ['--mode', 'ask'],
} as const;

function spawn(command: string, prefix: readonly string[], request: AgentRequest) {
  requireConsent(request);
  const args = [
    ...prefix,
    '-p',
    '--output-format',
    'stream-json',
    '--workspace',
    request.cwd,
    '--trust',
    ...CURSOR_MODES[request.permissions],
  ];
  if (request.permissions === 'guarded' || request.permissions === 'auto') {
    for (const folder of request.commitFolders ?? []) args.push('--add-dir', folder);
  }
  if (request.model !== null) args.push('--model', request.model);
  args.push(pointer(request));
  return {
    command,
    args,
    cwd: request.cwd,
    env: { ...request.env },
    stdin: '',
    files: [{ path: promptPath(request), content: wholePrompt(request) }],
  };
}

/**
 * A tool call's name and input: `tool_call` is keyed by its kind, such as `shellToolCall` with
 * its `args`, or is a `function` with a name and its arguments as JSON.
 */
function toolOf(call: unknown): { name: string; input: unknown; result: unknown } {
  if (!isObject(call)) return { name: 'tool', input: {}, result: undefined };
  if (isObject(call.function)) {
    const name = words(call.function.name) ?? 'tool';
    let input: unknown = call.function.arguments;
    if (typeof input === 'string') {
      try {
        input = JSON.parse(input);
      } catch {
        input = {};
      }
    }
    return { name, input, result: call.function.result };
  }
  const [kind] = Object.keys(call);
  const body = kind === undefined ? undefined : call[kind];
  const name = kind === undefined ? 'tool' : kind.replace(/ToolCall$/, '') || 'tool';
  return {
    name,
    input: isObject(body) ? body.args : undefined,
    result: isObject(body) ? body.result : undefined,
  };
}

/** Whether a finished tool call's result says it was not allowed to run. */
function refused(result: unknown): boolean {
  if (!isObject(result) || 'success' in result) return false;
  if ('rejected' in result || 'permissionDenied' in result) return true;
  const error = isObject(result.error) ? result.error : {};
  const said = `${words(result.error) ?? ''} ${words(error.message) ?? ''} ${words(result.reason) ?? ''}`;
  return saysDenied(said);
}

/**
 * Reads `--output-format stream-json`: `system` names the chat, each `assistant` event is a
 * message, each tool is a `tool_call` that starts and completes, and one `result` ends the call.
 */
export function cursorParser(context: ParserContext): LineParser {
  const calls = new Map<string, { name: string; summary: string }>();
  let last = '';
  let ended = false;

  const assistant = (message: Json): RunEvent[] => {
    const body = isObject(message.message) ? message.message : {};
    const content = Array.isArray(body.content) ? body.content : [];
    const text = context
      .mask(
        content
          .map((part) => (isObject(part) && part.type === 'text' ? (words(part.text) ?? '') : ''))
          .join(''),
      )
      .trim();
    if (text === '') return [];
    last = text;
    return [{ type: 'text', text }];
  };

  const toolCall = (message: Json): RunEvent[] => {
    const id = words(message.call_id) ?? '';
    const { name, input, result } = toolOf(message.tool_call);
    if (message.subtype === 'started') {
      const summary = toolLine(name, input, context);
      calls.set(id, { name, summary });
      return [{ type: 'tool', name, summary }];
    }
    const call = calls.get(id);
    if (message.subtype !== 'completed' || call === undefined || !refused(result)) return [];
    return [{ type: 'permission_denied', tool: call.name, summary: call.summary }];
  };

  const result = (message: Json): RunEvent[] => {
    ended = true;
    const said = words(message.result);
    if (message.subtype === 'success' && message.is_error !== true) {
      return [{ type: 'result', ok: true, text: said === undefined ? last : context.mask(said) }];
    }
    return [
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: context.mask(said ?? (last || 'Cursor CLI reported an error.')),
      },
    ];
  };

  const parse: LineParser = (line) => {
    const message = jsonLine(line);
    if (message === undefined) return [];
    switch (message.type) {
      case 'system': {
        const id = words(message.session_id);
        const model = words(message.model);
        if (message.subtype !== 'init' || id === undefined) return [];
        return [{ type: 'session', id, ...(model !== undefined && { model }) }];
      }
      case 'assistant':
        return assistant(message);
      case 'tool_call':
        return toolCall(message);
      case 'result':
        return result(message);
      default:
        return [];
    }
  };
  parse.end = (exitCode, stderr) => {
    if (ended) return [];
    if (exitCode === 0) return [{ type: 'result', ok: true, text: last }];
    // Cursor prints no JSON when it fails: its reason is on stderr.
    return [
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: context.mask(failure('Cursor CLI', exitCode, stderr)),
      },
    ];
  };
  return parse;
}

/** The Cursor CLI adapter. */
export function cursorAdapter(options: AdapterOptions = {}): AgentAdapter {
  const command = options.command ?? 'cursor-agent';
  const prefix = [...(options.args ?? [])];
  const probe = options.probe ?? runProbe;
  return {
    id: 'cursor',
    title: 'Cursor CLI',
    experimental: true,
    capabilities: {
      resume: false,
      stream: true,
      usage: false,
      mcp: false,
      approvalBridge: false,
      structuredOutput: false,
      permissions: true,
    },
    projectFiles: ['.cursor/'],
    detect: (env) => detectVersion(probe, command, prefix, env),
    start: (request) => spawn(command, prefix, request),
    resume: () => {
      throw new Error('Cursor CLI cannot continue a chat here; the conductor starts it again.');
    },
    parser: cursorParser,
  };
}
