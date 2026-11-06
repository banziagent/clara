/**
 * Google Antigravity CLI (D8): experimental, written from Antigravity's documentation and never
 * run against the real CLI. It runs `agy` headless in the worktree with `stream-json` going both
 * ways: the run's rules and the prompt go in as one user event on stdin, which keeps a long
 * ticket off the command line, and the events it prints come back keyed by `event`.
 *
 * - Antigravity takes Clara's tools only from a file in the repository or the person's home,
 *   and Clara writes to neither, so a run has no Clara tools: the agent ends with its question
 *   or its summary as its last message.
 * - `guarded` is `--mode accept-edits`: edits in the worktree go ahead, and a command that needs
 *   approval is refused, because a headless run cannot ask. Antigravity reads its command rules
 *   only from the person's own settings, so it can commit in a guarded run only when those
 *   allow `command(git add)` and `command(git commit)`; Clara never writes there. `read-only` is
 *   `--mode plan`. What Antigravity's own `auto` mode allows is not documented, so `auto` is held
 *   as `guarded`. `open` skips every prompt, with this machine's consent.
 * - Antigravity has no turn or spend limit and reports no spend: only the run's time limit binds.
 * - It reads `.agents/mcp_config.json` in the repository, which starts programs, so that file is
 *   trusted like the checks before a run (D-112).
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
  count,
  detectVersion,
  failure,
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

/** The flags that hold Antigravity to each profile. */
export const ANTIGRAVITY_MODES = {
  guarded: ['--mode', 'accept-edits'],
  // What Antigravity's `auto` mode allows is not documented; Clara gives it no more than guarded.
  auto: ['--mode', 'accept-edits'],
  open: ['--dangerously-skip-permissions'],
  'read-only': ['--mode', 'plan'],
} as const;

/** One user message, as Antigravity reads `--input-format stream-json`. */
const userEvent = (content: string): string =>
  `${JSON.stringify({ event: 'user', message: { content } })}\n`;

function spawn(
  command: string,
  prefix: readonly string[],
  request: AgentRequest,
  session?: string,
) {
  requireConsent(request);
  const args = [
    ...prefix,
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    ...ANTIGRAVITY_MODES[request.permissions],
  ];
  if (request.model !== null) args.push('--model', request.model);
  if (session !== undefined) args.push('--conversation', session);
  return {
    command,
    args,
    cwd: request.cwd,
    env: { ...request.env },
    // A conversation that goes on already has the rules; a new one is given them first.
    stdin: userEvent(session === undefined ? wholePrompt(request) : request.prompt),
    files: [],
  };
}

/** An event's payload, which Antigravity nests under the event's own name. */
const payload = (message: Json, name: string): Json => {
  const nested = message[name];
  return isObject(nested) ? nested : message;
};

/**
 * Reads `--output-format stream-json`: `step_update` events carry the conversation, the
 * assistant's text in pieces and each tool, and one `result` ends the call with its tokens.
 */
export function antigravityParser(context: ParserContext): LineParser {
  const buffer = textBuffer();
  const tools = new Map<string, { name: string; summary: string }>();
  let session: string | undefined;
  let model: string | undefined;
  let last = '';
  let ended = false;

  const flush = (): RunEvent[] => {
    const events = buffer.flush();
    for (const event of events) if (event.type === 'text') last = event.text;
    return events;
  };

  /** A session event the first time the conversation is named. */
  const named = (body: Json): RunEvent[] => {
    const id = words(body.conversation_id);
    if (id === undefined || session !== undefined) return [];
    session = id;
    return [{ type: 'session', id, ...(model !== undefined && { model }) }];
  };

  const step = (body: Json): RunEvent[] => {
    const events = named(body);
    if (body.step_type === 'agent_response') {
      if (typeof body.text_delta === 'string') buffer.add(body.text_delta);
      return events;
    }
    if (body.step_type !== 'tool') return events;
    const info = isObject(body.tool_info) ? body.tool_info : {};
    const name = words(info.name) ?? words(body.tool_name) ?? 'tool';
    const key = String(body.step_index ?? name);
    let call = tools.get(key);
    if (call === undefined) {
      call = { name, summary: toolLine(name, info.parameters, context) };
      tools.set(key, call);
      events.push(...flush(), { type: 'tool', ...call });
    }
    const error =
      words(info.error) ?? (isObject(info.error) ? words(info.error.message) : undefined);
    if (body.state === 'DONE' && error !== undefined && saysDenied(error)) {
      events.push({ type: 'permission_denied', tool: call.name, summary: call.summary });
    }
    return events;
  };

  const result = (body: Json): RunEvent[] => {
    ended = true;
    const events = [...named(body), ...flush()];
    const usage = isObject(body.usage) ? body.usage : {};
    events.push({
      type: 'usage',
      input_tokens: count(usage.input_tokens),
      output_tokens: count(usage.output_tokens),
      turns: typeof body.num_turns === 'number' ? count(body.num_turns) : null,
      cost_usd: null,
      cumulative: false,
    });
    const said = words(body.response) ?? last;
    if (body.status === 'SUCCESS') {
      events.push({ type: 'result', ok: true, text: context.mask(said) });
    } else {
      const error =
        words(body.error) ?? (isObject(body.error) ? words(body.error.message) : undefined);
      const status = words(body.status) ?? 'no status';
      events.push({
        type: 'result',
        ok: false,
        stop: 'error',
        text: context.mask(error ?? `Antigravity ended the conversation as ${status}.`),
      });
    }
    return events;
  };

  const parse: LineParser = (line) => {
    const message = jsonLine(line);
    if (message === undefined) return [];
    switch (message.event) {
      case 'init':
        // The model is named here, the conversation only by the steps that follow.
        model = words(payload(message, 'init').model);
        return [];
      case 'step_update':
        return step(payload(message, 'step_update'));
      case 'result':
        return result(payload(message, 'result'));
      default:
        return [];
    }
  };
  parse.end = (exitCode, stderr) => {
    const events = flush();
    if (ended) return events;
    if (exitCode === 0) return [...events, { type: 'result', ok: true, text: last }];
    return [
      ...events,
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: context.mask(failure('Antigravity', exitCode, stderr)),
      },
    ];
  };
  return parse;
}

/** The Antigravity CLI adapter. */
export function antigravityAdapter(options: AdapterOptions = {}): AgentAdapter {
  const command = options.command ?? 'agy';
  const prefix = [...(options.args ?? [])];
  const probe = options.probe ?? runProbe;
  return {
    id: 'antigravity',
    title: 'Antigravity CLI',
    experimental: true,
    capabilities: {
      resume: true,
      stream: true,
      usage: true,
      mcp: false,
      approvalBridge: false,
      structuredOutput: false,
      permissions: true,
    },
    projectFiles: ['.agents/mcp_config.json'],
    detect: (env) => detectVersion(probe, command, prefix, env),
    start: (request) => spawn(command, prefix, request),
    resume: (request, session) => spawn(command, prefix, request, session),
    parser: antigravityParser,
  };
}
