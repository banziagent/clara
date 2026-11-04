/**
 * The scripted agent of Demo 1 (`clara demo`, D-111), started by the `demo` adapter where a
 * real agent's program would be. It plays its ticket's script from the demo's template, and
 * everything it does is real: it reads and writes files in its worktree, commits with git, and
 * checkpoints or asks its question through Clara's MCP server, which it starts from the
 * configuration the adapter wrote, as a real agent does. It calls no model and spends nothing.
 *
 *   --session <id> | --resume <id>   start a session, or play its next call
 *   --mcp-config <file>               how to start Clara's MCP server
 *   --permissions <profile>           `read-only` makes it the reviewer: it reads and writes nothing
 *   --script <folder>                 the demo's template
 *   --pace <ms>                       how long it takes over each step, so a person can watch
 *
 * It prints Clara's run events, one JSON line each, and ends with a result.
 */
import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RunEvent } from '../library/conductor/adapter.js';
import {
  DEMO_SCRIPT,
  type DemoScript,
  type DemoStep,
  parseDemoScript,
  workFile,
} from '../library/conductor/demo-script.js';
import { VERSION } from '../library/version.js';

/** How long one call to Clara's MCP server may take. */
const MCP_TIMEOUT_MS = 30_000;

function print(event: RunEvent): void {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

function finish(ok: boolean, text: string, turns = 0): never {
  print({
    type: 'usage',
    input_tokens: 0,
    output_tokens: 0,
    turns,
    cost_usd: 0,
    cumulative: false,
  });
  print({ type: 'result', ok, text, ...(!ok && { stop: 'error' as const }) });
  process.exit(0);
}

function refuse(message: string): never {
  process.stderr.write(`clara demo agent: ${message}\n`);
  process.exit(2);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// --- The command line --------------------------------------------------------------------------

const flags = new Map<string, string>();
const argv = process.argv.slice(2);
const KNOWN = ['--session', '--resume', '--mcp-config', '--permissions', '--script', '--pace'];
for (let index = 0; index < argv.length; index += 2) {
  const flag = argv[index] as string;
  const value = argv[index + 1];
  if (!KNOWN.includes(flag)) refuse(`unknown option ${flag}`);
  if (value === undefined) refuse(`${flag} needs a value`);
  flags.set(flag, value);
}
const session = flags.get('--session') ?? flags.get('--resume');
const mcpConfig = flags.get('--mcp-config');
const template = flags.get('--script');
if (session === undefined || mcpConfig === undefined || template === undefined) {
  refuse('it needs --session or --resume, --mcp-config and --script');
}
const pace = Math.max(0, Number(flags.get('--pace') ?? 0)) || 0;
const reviewing = flags.get('--permissions') === 'read-only';
const ticketId = process.env.CLARA_TICKET ?? '';
const actor = process.env.CLARA_ACTOR ?? '';
const agent = actor.startsWith('agent:') ? actor.slice('agent:'.length) : 'agent';
const cwd = process.cwd();

// A session's calls are counted in a file beside the adapter's own, the way an agent keeps a
// session to resume.
const statePath = join(
  dirname(mcpConfig),
  `demo-agent-${session.replace(/[^A-Za-z0-9._-]/g, '_')}.json`,
);
if (flags.has('--resume') && !existsSync(statePath)) refuse(`no session ${session} to resume`);
const state = existsSync(statePath)
  ? (JSON.parse(readFileSync(statePath, 'utf8')) as { calls: number })
  : { calls: 0 };

// Read as a stream: a synchronous read of a pipe not written yet fails when several start at once.
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const prompt = Buffer.concat(chunks).toString('utf8');

const script: DemoScript = parseDemoScript(readFileSync(join(template, DEMO_SCRIPT), 'utf8'));
print({ type: 'session', id: session, model: 'scripted' });

const ticket = script.tickets.find((each) => each.id === ticketId);
if (ticket?.script === undefined) {
  const scripted = script.tickets
    .filter((each) => each.script !== undefined)
    .map((each) => each.id);
  finish(
    false,
    `This is a simulation, and its agents only have scripts for ${scripted.join(', ')}. ${ticketId || 'This ticket'} is not one of them, so nothing was done.`,
  );
}
const plan = ticket.script;

// --- Clara's MCP server, over stdio ------------------------------------------------------------

interface McpConnection {
  call(tool: string, input: Record<string, unknown>): Promise<string>;
  close(): void;
}

/** A small MCP client: newline-delimited JSON-RPC on the server's standard input and output. */
async function connect(): Promise<McpConnection> {
  const config = JSON.parse(readFileSync(mcpConfig as string, 'utf8')) as {
    command: string;
    args: string[];
    env: Record<string, string>;
  };
  const child: ChildProcessWithoutNullStreams = spawn(config.command, config.args, {
    cwd,
    env: { ...process.env, ...config.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    errors = `${errors}${chunk}`.slice(-2000);
  });
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const gone = (why: string) => {
    for (const { reject } of waiting.values()) reject(new Error(`${why} ${errors.trim()}`.trim()));
    waiting.clear();
  };
  child.on('error', (error) => gone(`Clara's MCP server did not start: ${error.message}.`));
  child.on('exit', (code) => gone(`Clara's MCP server ended (exit code ${code ?? 'none'}).`));
  let buffer = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (line === '') continue;
      const message = JSON.parse(line) as {
        id?: number;
        result?: unknown;
        error?: { message?: string };
      };
      const pending = message.id === undefined ? undefined : waiting.get(message.id);
      if (pending === undefined) continue;
      waiting.delete(message.id as number);
      if (message.error !== undefined)
        pending.reject(new Error(message.error.message ?? 'MCP error'));
      else pending.resolve(message.result);
    }
  });
  const send = (message: Record<string, unknown>) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let next = 0;
  const request = (method: string, params: Record<string, unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      next += 1;
      const id = next;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`Clara's MCP server did not answer ${method} in time.`));
      }, MCP_TIMEOUT_MS);
      waiting.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      send({ id, method, params });
    });

  await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'clara-demo-agent', version: VERSION },
  });
  send({ method: 'notifications/initialized' });
  return {
    async call(tool, input) {
      const result = (await request('tools/call', { name: tool, arguments: input })) as {
        isError?: boolean;
        content?: { type: string; text?: string }[];
      };
      const text = (result.content ?? [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text ?? '')
        .join('\n');
      if (result.isError === true) throw new Error(text || `${tool} refused.`);
      return text;
    },
    close() {
      child.stdin.end();
      setTimeout(() => child.kill(), 2000).unref();
    },
  };
}

// --- The reviewer ------------------------------------------------------------------------------

function git(args: string[], env: Record<string, string> = {}): string {
  return execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

if (reviewing) {
  // It reads the change the way its prompt says to, and writes nothing.
  const range = /git diff ([A-Za-z0-9._/-]+\.\.\.[A-Za-z0-9._/-]+)/.exec(prompt)?.[1];
  const args =
    range === undefined ? ['show', '--stat', '--format=', 'HEAD'] : ['diff', '--stat', range];
  await sleep(pace);
  print({ type: 'tool', name: 'Bash', summary: `Bash: git ${args.join(' ')}` });
  const stat = git(args).trim().split('\n').at(-1)?.trim() ?? '';
  await sleep(pace);
  print({
    type: 'text',
    text: `Read the change${stat === '' ? '' : ` (${stat})`}, the ticket and its criteria.`,
  });
  await sleep(pace);
  finish(true, plan.review, 2);
}

// --- The author --------------------------------------------------------------------------------

state.calls += 1;
writeFileSync(statePath, `${JSON.stringify(state)}\n`);
const call = plan.calls[state.calls - 1];
if (call === undefined) {
  finish(
    true,
    `This is a simulation, and the script for ${ticket.id} has no more steps, so nothing changed. A real agent would carry on from what it was asked.`,
  );
}

const domain = script.board.git.email.split('@')[1] ?? 'example.com';
const author = {
  GIT_AUTHOR_NAME: agent,
  GIT_AUTHOR_EMAIL: `${agent}@${domain}`,
  GIT_COMMITTER_NAME: agent,
  GIT_COMMITTER_EMAIL: `${agent}@${domain}`,
};
let mcp: McpConnection | undefined;
const written: string[] = [];
let turns = 0;

async function step(each: DemoStep): Promise<'next' | 'stop'> {
  turns += 1;
  if ('say' in each) {
    print({ type: 'text', text: each.say });
  } else if ('read' in each) {
    print({ type: 'tool', name: 'Read', summary: `Read ${each.read}` });
    readFileSync(join(cwd, each.read));
  } else if ('write' in each) {
    print({ type: 'tool', name: 'Write', summary: `Write ${each.write}` });
    const to = join(cwd, each.write);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(template as string, workFile(ticket?.id as string, each)), to);
    if (!written.includes(each.write)) written.push(each.write);
  } else if ('commit' in each) {
    print({ type: 'tool', name: 'Bash', summary: `Bash: git commit -m "${each.commit}"` });
    git(['add', '--', ...written]);
    git(['commit', '-q', '-m', each.commit], author);
    written.length = 0;
  } else if ('checkpoint' in each) {
    print({
      type: 'tool',
      name: 'mcp__clara__clara_checkpoint',
      summary: `clara_checkpoint ${ticketId}`,
    });
    mcp ??= await connect();
    await mcp.call('clara_checkpoint', {
      id: ticketId,
      done: each.checkpoint.done,
      ...(each.checkpoint.handoff !== undefined && { handoff: each.checkpoint.handoff }),
    });
  } else {
    print({ type: 'tool', name: 'mcp__clara__clara_block', summary: `clara_block ${ticketId}` });
    mcp ??= await connect();
    await mcp.call('clara_block', { id: ticketId, ...each.block });
    return 'stop';
  }
  return 'next';
}

try {
  for (const each of call.steps) {
    await sleep(pace);
    if ((await step(each)) === 'stop') break;
  }
} catch (error) {
  mcp?.close();
  print({ type: 'error', message: (error as Error).message });
  finish(false, `The demo's agent could not play its script: ${(error as Error).message}`, turns);
}
mcp?.close();
await sleep(pace);
finish(true, call.summary, turns);
