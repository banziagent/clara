/**
 * GitHub Copilot CLI (D8): experimental, written from GitHub's documentation and never run
 * against the real CLI. It runs `copilot` headless in the worktree with the run's rules and the
 * prompt piped on stdin, and reads its words as plain text: the documentation does not say what
 * its JSON lines hold.
 *
 * - Clara chooses the session (`--session-id`, a UUID), so a run is continued by that id.
 * - Clara's tools are given for the session alone with `--additional-mcp-config`, from a file in
 *   the session's scratch folder. Clara never passes `--trust-folder`, so the repository's own
 *   MCP servers are skipped, as the documentation says of a headless run.
 * - A headless run refuses whatever needs approval. `guarded` allows writing files, git's reads
 *   and committing, the board's own commands and Clara's tools. `auto` adds Copilot's own
 *   reviewer (`--assisted-approval`). `read-only` allows git's reads and Clara's tools. `open`
 *   allows everything, with this machine's consent. A refusal beats an allow in Copilot, so
 *   pushing and rewriting history are refused in every profile, `open` included.
 * - A skill in the repository can name tools it may use, so the skill folders Copilot reads are
 *   trusted like the checks before a run (D-112), with the MCP files it reads when told to.
 * - Copilot reports no tokens or spend Clara can read, and has no turn or spend limit Clara can
 *   give it: only the run's time limit binds.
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
  detectVersion,
  failure,
  GIT_ALLOWED,
  GIT_DENIED,
  GIT_READS_WITH_OUTPUT,
  requireConsent,
  wholePrompt,
} from './common.js';

/**
 * Git commands that only read, with any arguments. Copilot's patterns match a command by its
 * start alone, so no rule can refuse `--output` within one: the reads that take it are allowed
 * only as they are, with no arguments.
 */
const GIT_READS = GIT_ALLOWED.filter(
  (command) =>
    command !== 'git add' && command !== 'git commit' && !GIT_READS_WITH_OUTPUT.includes(command),
);

/** A command and anything after it, as Copilot's pattern says it. */
const stem = (command: string): string => `shell(${command}:*)`;

/**
 * A declared command as Copilot's pattern: exactly it. A command with a comma or a bracket in
 * it cannot be written in Copilot's list, so it is left out and asked, which a headless run
 * refuses.
 */
const exact = (command: string): string | undefined =>
  /[,()]/.test(command) ? undefined : `shell(${command})`;

/** What a run may do without asking, by profile. */
export function copilotAllowed(request: AgentRequest): string[] {
  const allowed = [
    'clara',
    ...GIT_READS.map(stem),
    ...GIT_READS_WITH_OUTPUT.map((git) => `shell(${git})`),
    ...(request.reads ?? []).flatMap((read) => exact(read) ?? []),
  ];
  if (request.permissions === 'guarded' || request.permissions === 'auto') {
    const commands = request.commands.flatMap(commandParts).map(exact);
    allowed.push(
      'write',
      stem('git add'),
      stem('git commit'),
      ...commands.filter((rule) => rule !== undefined),
    );
  }
  return [...new Set(allowed)];
}

/** What a run may never do. */
export const COPILOT_DENIED = GIT_DENIED.map(stem);

/** Where Clara's MCP server is described for a session. */
const mcpPath = (request: AgentRequest): string => join(request.scratch, 'copilot-mcp.json');

/** Clara's MCP server, as Copilot's MCP config holds one. */
export function copilotMcp(request: AgentRequest): string {
  const { command, args, env } = request.mcp;
  return `${JSON.stringify(
    { mcpServers: { clara: { type: 'local', command, args, env, tools: ['*'] } } },
    null,
    2,
  )}\n`;
}

function spawn(
  command: string,
  prefix: readonly string[],
  request: AgentRequest,
  session?: string,
) {
  requireConsent(request);
  const args = [
    ...prefix,
    '-C',
    request.cwd,
    '--session-id',
    session ?? request.session,
    '--silent',
    '--no-ask-user',
    '--no-auto-update',
    `--additional-mcp-config=@${mcpPath(request)}`,
  ];
  if (request.permissions === 'open') args.push('--allow-all');
  else args.push('--allow-tool', copilotAllowed(request).join(', '));
  if (request.permissions === 'auto') args.push('--assisted-approval');
  args.push('--deny-tool', COPILOT_DENIED.join(', '));
  if (request.model !== null) args.push('--model', request.model);
  return {
    command,
    args,
    cwd: request.cwd,
    env: { ...request.env },
    // A session that goes on already has the rules; a new one is given them first.
    stdin: session === undefined ? wholePrompt(request) : request.prompt,
    files: [{ path: mcpPath(request), content: copilotMcp(request) }],
  };
}

/** How much of what it said is kept for its last word. */
const SAID_CHARS = 4000;

/**
 * Reads `--silent` text: the agent's words, a line at a time. Its last word is what it said, as
 * the run's rules ask it to end with a question or a summary.
 */
export function copilotParser(context: ParserContext): LineParser {
  let said = '';
  const parse: LineParser = (line) => {
    const text = context.mask(line).trimEnd();
    if (text.trim() === '') return [];
    said = `${said}\n${text}`.slice(-SAID_CHARS);
    return [{ type: 'text', text }];
  };
  parse.end = (exitCode, stderr): RunEvent[] => {
    if (exitCode === 0) return [{ type: 'result', ok: true, text: said.trim() }];
    return [
      {
        type: 'result',
        ok: false,
        stop: 'error',
        text: context.mask(failure('Copilot CLI', exitCode, stderr)),
      },
    ];
  };
  return parse;
}

/** The GitHub Copilot CLI adapter. */
export function copilotAdapter(options: AdapterOptions = {}): AgentAdapter {
  const command = options.command ?? 'copilot';
  const prefix = [...(options.args ?? [])];
  const probe = options.probe ?? runProbe;
  return {
    id: 'copilot',
    title: 'Copilot CLI',
    experimental: true,
    capabilities: {
      resume: true,
      stream: true,
      usage: false,
      mcp: true,
      approvalBridge: false,
      structuredOutput: false,
      permissions: true,
    },
    projectFiles: [
      '.mcp.json',
      '.github/mcp.json',
      '.github/skills/',
      '.agents/skills/',
      '.claude/skills/',
    ],
    detect: (env) => detectVersion(probe, command, prefix, env),
    start: (request) => spawn(command, prefix, request),
    resume: (request, session) => spawn(command, prefix, request, session),
    parser: (context: ParserContext) => copilotParser(context),
  };
}
