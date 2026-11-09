/**
 * Gemini CLI (D8): experimental, written from Gemini CLI's documentation and never run against
 * the real CLI. It runs `gemini` headless with `--output-format stream-json` in the worktree,
 * with the run's rules and the prompt on stdin, and reads the JSON lines it prints.
 *
 * - Gemini CLI takes Clara's tools only from a settings file in the repository or the person's
 *   home, and Clara writes to neither, so a run has no Clara tools: the agent ends with its
 *   question or its summary as its last message.
 * - A profile is held by Gemini's approval mode and a policy file of Clara's own, given with
 *   `--admin-policy`, the highest tier, which wins over the person's rules and over `yolo`.
 *   `guarded` accepts edits (`auto_edit`) and allows git's reads, committing, and the board's
 *   own commands; anything else is asked, which a headless run refuses. `read-only` is `plan`.
 *   Gemini CLI has no reviewer of its own, so `auto` is held as `guarded`. `open` is `yolo`.
 *   Pushing and rewriting history are refused in every profile. A policy file in Gemini's
 *   system folder makes Gemini ignore Clara's, as its documentation says.
 * - Gemini CLI has no turn or spend limit, and reports no spend: only the run's time limit binds.
 * - It reads `.gemini/` in the repository (settings, which can start servers, an `.env`,
 *   extensions), so the files there are trusted like the checks before a run (D-112). Clara
 *   never passes `--skip-trust`.
 * - Whether a headless run continues a session by id is not documented, so a run that needs
 *   more is started again with the whole ticket.
 * - For most people Gemini CLI was replaced by Antigravity on 18 June 2026; it still serves a
 *   paid API key or Gemini Code Assist.
 */
import { join } from 'node:path';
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
  textBuffer,
  toolLine,
  wholePrompt,
  words,
} from './common.js';

/** Gemini's approval mode for each profile. */
export const GEMINI_MODES = {
  guarded: 'auto_edit',
  // Gemini CLI has no reviewer of its own to decide; Clara gives it no more than guarded.
  auto: 'auto_edit',
  open: 'yolo',
  'read-only': 'plan',
} as const;

/** Gemini CLI's exit code when it reached the turn limit in its settings. */
const TURN_LIMIT_EXIT = 53;

/** The words after the prompt on stdin, which Gemini CLI reads as one message. */
export const GEMINI_LEAD = 'Do the work described above, following its rules.';

/** A rule of Gemini's policy engine, in TOML. */
function rule(prefix: string, decision: 'allow' | 'deny', priority: number): string {
  return [
    '[[rule]]',
    'toolName = "run_shell_command"',
    `commandPrefix = ${JSON.stringify(prefix)}`,
    `decision = "${decision}"`,
    `priority = ${priority}`,
    '',
  ].join('\n');
}

/** A rule refusing any command that matches a regular expression, above every allow. */
function denyMatching(pattern: string): string {
  return [
    '[[rule]]',
    'toolName = "run_shell_command"',
    `commandRegex = ${JSON.stringify(pattern)}`,
    'decision = "deny"',
    'priority = 900',
    '',
  ].join('\n');
}

/** The policy for a request: what it may run without asking, and what it may never run. */
export function geminiPolicy(request: AgentRequest): string {
  const allowed =
    request.permissions === 'guarded' || request.permissions === 'auto'
      ? [...GIT_ALLOWED, ...request.commands.flatMap(commandParts)]
      : [];
  return [
    `# Clara's rules for run ${request.run} of ${request.ticket}, for this run only.`,
    '',
    ...[...new Set(allowed)].map((prefix) => rule(prefix, 'allow', 100)),
    // Higher than any allow, so a command that matches both is refused.
    ...GIT_DENIED.map((prefix) => rule(prefix, 'deny', 900)),
    // A git command naming `--output` or a redirection writes a file no prefix looks at.
    denyMatching('^\\s*git\\b.*(--output|>)'),
  ].join('\n');
}

/** The policy folder of a run, in its scratch folder. */
const policyFolder = (request: AgentRequest): string => join(request.scratch, 'gemini-policy');

function spawn(command: string, prefix: readonly string[], request: AgentRequest) {
  requireConsent(request);
  const folder = policyFolder(request);
  const args = [
    ...prefix,
    '--output-format',
    'stream-json',
    '--approval-mode',
    GEMINI_MODES[request.permissions],
    '--admin-policy',
    folder,
  ];
  if (request.model !== null) args.push('--model', request.model);
  args.push('--prompt', GEMINI_LEAD);
  return {
    command,
    args,
    cwd: request.cwd,
    env: { ...request.env },
    stdin: wholePrompt(request),
    files: [{ path: join(folder, 'clara.toml'), content: geminiPolicy(request) }],
  };
}

/**
 * Reads `--output-format stream-json`: `init` names the session, the assistant's messages
 * stream in pieces, each tool is a `tool_use` and its `tool_result`, and one `result` ends the
 * call with its tokens.
 */
export function geminiParser(context: ParserContext): LineParser {
  const buffer = textBuffer();
  const calls = new Map<string, { name: string; summary: string }>();
  let last = '';
  let ended = false;

  /** The message streamed so far, as one text event, kept as the agent's last word. */
  const flush = (): RunEvent[] => {
    const events = buffer.flush();
    for (const event of events) if (event.type === 'text') last = event.text;
    return events;
  };

  const tool = (message: Json): RunEvent[] => {
    const name = words(message.tool_name) ?? 'tool';
    const summary = toolLine(name, message.parameters, context);
    const id = words(message.tool_id);
    if (id !== undefined) calls.set(id, { name, summary });
    return [...flush(), { type: 'tool', name, summary }];
  };

  const toolResult = (message: Json): RunEvent[] => {
    if (message.status !== 'error') return [];
    const error = isObject(message.error) ? message.error : {};
    const said = `${words(error.type) ?? ''} ${words(error.message) ?? ''}`;
    const call = calls.get(words(message.tool_id) ?? '');
    if (call === undefined || !saysDenied(said)) return [];
    return [{ type: 'permission_denied', tool: call.name, summary: call.summary }];
  };

  const result = (message: Json): RunEvent[] => {
    ended = true;
    const events = flush();
    const stats = isObject(message.stats) ? message.stats : {};
    events.push({
      type: 'usage',
      input_tokens: count(stats.input_tokens),
      output_tokens: count(stats.output_tokens),
      turns: null,
      cost_usd: null,
      cumulative: false,
    });
    if (message.status === 'success') {
      events.push({ type: 'result', ok: true, text: last });
    } else {
      const error = isObject(message.error) ? words(message.error.message) : words(message.error);
      events.push({
        type: 'result',
        ok: false,
        stop: 'error',
        text: context.mask(error ?? (last || 'Gemini CLI reported an error.')),
      });
    }
    return events;
  };

  const parse: LineParser = (line) => {
    const message = jsonLine(line);
    if (message === undefined) return [];
    switch (message.type) {
      case 'init': {
        const id = words(message.session_id);
        const model = words(message.model);
        return id === undefined
          ? []
          : [{ type: 'session', id, ...(model !== undefined && { model }) }];
      }
      case 'message':
        if (message.role !== 'assistant' || typeof message.content !== 'string') return [];
        // A whole message, rather than a piece of one, stands alone.
        if (message.delta !== true) {
          const events = flush();
          buffer.add(message.content);
          return [...events, ...flush()];
        }
        buffer.add(message.content);
        return [];
      case 'tool_use':
        return tool(message);
      case 'tool_result':
        return toolResult(message);
      case 'error': {
        const said = words(message.message);
        if (said === undefined || message.severity === 'warning') return [];
        return [{ type: 'error', message: context.mask(said).slice(0, 600) }];
      }
      case 'result':
        return result(message);
      default:
        return [];
    }
  };
  parse.end = (exitCode, stderr) => {
    const events = flush();
    if (exitCode === TURN_LIMIT_EXIT) {
      // The limit is the person's own `model.maxSessionTurns`, not the run's, which Gemini
      // CLI cannot be given: so it is an error here, not the run's turn limit.
      return [
        ...events,
        {
          type: 'result',
          ok: false,
          stop: 'error',
          text: 'Gemini CLI stopped at the turn limit in its own settings (exit code 53).',
        },
      ];
    }
    if (ended) return events;
    if (exitCode === 0) return [...events, { type: 'result', ok: true, text: last }];
    return [
      ...events,
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: context.mask(failure('Gemini CLI', exitCode, stderr)),
      },
    ];
  };
  return parse;
}

/** The Gemini CLI adapter. */
export function geminiAdapter(options: AdapterOptions = {}): AgentAdapter {
  const command = options.command ?? 'gemini';
  const prefix = [...(options.args ?? [])];
  const probe = options.probe ?? runProbe;
  return {
    id: 'gemini',
    title: 'Gemini CLI',
    experimental: true,
    capabilities: {
      resume: false,
      stream: true,
      usage: true,
      mcp: false,
      approvalBridge: false,
      structuredOutput: false,
      permissions: true,
    },
    projectFiles: ['.gemini/'],
    detect: (env) => detectVersion(probe, command, prefix, env),
    start: (request) => spawn(command, prefix, request),
    resume: () => {
      throw new Error('Gemini CLI cannot continue a session here; the conductor starts it again.');
    },
    parser: geminiParser,
  };
}
