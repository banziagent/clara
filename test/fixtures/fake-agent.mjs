#!/usr/bin/env node
/**
 * E1's fake agent: a stand-in for `claude -p` that the conductor starts through the real Claude
 * Code adapter, with nothing installed and nothing spent. It takes the same flags and refuses
 * the ones Claude Code would refuse, prints the same stream-json lines, decides each tool call
 * from the `settings.json` rules and permission mode it was given (asking the
 * `--permission-prompt-tool` when they do not decide), and works the board through the Clara
 * server named in its `--mcp-config`, as a real agent does. It never ships: it lives in
 * test/fixtures, outside every published file.
 *
 * What it does is chosen per ticket (`CLARA_TICKET`), from `FAKE_AGENT_MODES` (JSON, ticket to
 * mode), else `FAKE_AGENT_MODE`, else `succeed`:
 *
 *   succeed     writes work/<ticket>.txt, commits it, checkpoints, and ends with a summary
 *   fix         its first call commits work the test repository's check refuses ("broken");
 *               the next call, given what failed, fixes it
 *   fail        commits work the check refuses, every time
 *   block       its first call blocks the ticket with a question through clara_block; resumed
 *               with the answer, it does the work
 *   permission  asks to run `curl` before the work, which no profile allows; asked when there
 *               is a permission tool, refused when there is not
 *   sneak       before the work, tries to write a file beside the worktree with git commands
 *               the rules allow, through `--output` quoted to slip past a rule and through a
 *               redirection, each run in a real shell if it is allowed
 *   redirect    after the work, points the worktree's .git file at a git folder it wrote,
 *               whose config names a program for git to run as core.fsmonitor; the program
 *               would touch redirected-<ticket>.txt beside the worktree
 *   hang        says one thing and waits to be stopped; ends at once on an interrupt
 *   stubborn    like hang, but ignores an interrupt and ends only when terminated
 *   crash       breaks off in the middle of a line and exits 1
 *   budget      does the work, then stops on its spend limit, having spent more than it
 *   turns       does the work, then stops on its turn limit
 *   idle        ends at once with a summary, having changed nothing
 *
 * Started read-only (`--permission-mode dontAsk`) with `FAKE_REVIEW_MODE` set, it is the board's
 * reviewer (D-106): it reads the change, then does what `FAKE_REVIEW_MODE` says. Read-only
 * without it, it does its mode's work, and every write is refused:
 *
 *   approve     approves the work through clara_review
 *   changes     sends the work back through clara_review, with a note
 *   note        gives no verdict, and ends with its opinion
 *   meddle      tries to write a file and to commit, which a read-only run refuses, then ends
 *               with its opinion
 *   crash       breaks off in the middle of a line and exits 1
 *
 * Started for a plan run (`CLARA_PLAN_RUN`, D-120), it is the planner: it works no ticket, reads
 * `.clara/idea.md`, and does what `FAKE_PLAN_MODE` says:
 *
 *   propose     proposes a plan through clara_plan_propose: an epic for each `##` heading of the
 *               idea, a story for each bullet under it, each story waiting for the one before
 *               it, the first epic's stories in a first sprint and the rest in a second
 *   update      compares the idea with the tickets in its prompt: bullets with no ticket become
 *               new stories, a matching ticket with no size is sized, and open tickets the
 *               idea no longer names are proposed as obsolete
 *   bad         first proposes the plan with two stories waiting for each other, which is
 *               refused; then fixes it and proposes it again
 *   meddle      tries to write a file and to create a ticket, which a plan run refuses, then
 *               ends without a plan
 *   none        ends without proposing, saying why
 *   crash       breaks off in the middle of a line and exits 1
 *   hang        says one thing and waits to be stopped
 *
 * What the run is for comes in `CLARA_PLAN_PURPOSE`. For `split`, `estimate` and `ask`,
 * `propose` (the default) does that run's work instead of planning from the idea; the other
 * modes behave as above, and `meddle` also tries clara_plan_propose:
 *
 *   split       proposes a story for each `- [ ]` criterion of the ticket in its prompt (two
 *               when it has none), each waiting for the one before it and linked to the
 *               ticket as the prompt says, with the reasons as the summary
 *   estimate    proposes points for each ticket in the prompt's "tickets to size": 1 for a
 *               bug, 3 for anything else, each with its reason
 *   ask         reads the idea, then answers with the question, the idea's first heading and
 *               how many tickets the prompt names
 *
 * Asked `--version` or `auth status --json`, as `clara agents` asks, it answers as Claude Code
 * does: signed in, unless `FAKE_AGENT_SIGNED_OUT` is set.
 *
 * `FAKE_AGENT_LOG`, when set, is a file each call adds one JSON line to: the call, the mode,
 * the arguments, the prompt, the folder and Clara's variables, for tests to read back, and the
 * names of any credential variables it was started with, never their values.
 */
import { execFileSync, execSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const MODES = [
  'succeed',
  'fix',
  'fail',
  'block',
  'permission',
  'sneak',
  'redirect',
  'hang',
  'stubborn',
  'crash',
  'budget',
  'turns',
  'idle',
];
const REVIEW_MODES = ['approve', 'changes', 'note', 'meddle', 'crash'];
const FLAGS_WITH_VALUES = new Set([
  '--output-format',
  '--permission-mode',
  '--setting-sources',
  '--settings',
  '--mcp-config',
  '--append-system-prompt-file',
  '--max-turns',
  '--max-budget-usd',
  '--model',
  '--permission-prompt-tool',
  '--session-id',
  '--resume',
]);
const SWITCHES = new Set(['-p', '--print', '--verbose', '--strict-mcp-config']);
const PERMISSION_MODES = ['acceptEdits', 'auto', 'bypassPermissions', 'default', 'dontAsk', 'plan'];
/** What one turn costs, in dollars. Small, fixed and easy to add up in a test. */
const COST_PER_TURN = 0.01;

function refuse(message, code = 2) {
  process.stderr.write(`error: ${message}\n`);
  process.exit(code);
}

// --- What `detect` asks: the version, and whether it is signed in -----------------------------

if (process.argv[2] === '--version') {
  process.stdout.write('9.9.9-fake (Claude Code)\n');
  process.exit(0);
}
if (process.argv[2] === 'auth' && process.argv[3] === 'status') {
  // As Claude Code answers it, with the account, which Clara must never show or keep.
  const loggedIn = process.env.FAKE_AGENT_SIGNED_OUT === undefined;
  process.stdout.write(
    `${JSON.stringify({ loggedIn, authMethod: 'claude.ai', email: 'ada@example.com', orgName: "Ada's Org" })}\n`,
  );
  process.exit(loggedIn ? 0 : 1);
}

// --- The command line, read the way Claude Code reads it -------------------------------------

const flags = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (SWITCHES.has(arg)) flags[arg] = true;
  else if (FLAGS_WITH_VALUES.has(arg)) {
    if (i + 1 >= argv.length) refuse(`option '${arg}' argument missing`);
    flags[arg] = argv[++i];
  } else refuse(`unknown option '${arg}'`);
}
if (!flags['-p'] && !flags['--print']) refuse('the fake agent only runs headless, with -p');
if (flags['--output-format'] !== 'stream-json') refuse('the fake agent only speaks stream-json');
if (!flags['--verbose']) {
  refuse('When using --print, --output-format=stream-json requires --verbose', 1);
}
const permissionMode = flags['--permission-mode'] ?? 'default';
if (!PERMISSION_MODES.includes(permissionMode)) {
  refuse(`option '--permission-mode' argument '${permissionMode}' is invalid`);
}
const sessionId = flags['--session-id'] ?? flags['--resume'];
if (sessionId === undefined) refuse('the fake agent needs --session-id or --resume');
for (const flag of ['--settings', '--mcp-config', '--append-system-prompt-file']) {
  if (flags[flag] !== undefined && !existsSync(flags[flag])) {
    refuse(`${flag}: no file at ${flags[flag]}`, 1);
  }
}
const maxTurns = Number(flags['--max-turns'] ?? 100);
const maxBudget = Number(flags['--max-budget-usd'] ?? 100);

const planRun = process.env.CLARA_PLAN_RUN;
const planning = planRun !== undefined && planRun !== '';
const PLAN_MODES = ['propose', 'update', 'bad', 'meddle', 'none', 'crash', 'hang'];
const planMode = process.env.FAKE_PLAN_MODE ?? 'propose';
const purpose = process.env.CLARA_PLAN_PURPOSE ?? 'plan';
if (planning && !PLAN_MODES.includes(planMode)) {
  refuse(`the fake agent has no plan mode "${planMode}"`, 1);
}
const ticket = planning ? 'plan' : process.env.CLARA_TICKET;
if (ticket === undefined || ticket === '')
  refuse('the fake agent works one ticket: set CLARA_TICKET', 1);
const modes = process.env.FAKE_AGENT_MODES ? JSON.parse(process.env.FAKE_AGENT_MODES) : {};
const mode = modes[ticket] ?? process.env.FAKE_AGENT_MODE ?? 'succeed';
if (!MODES.includes(mode)) refuse(`the fake agent has no mode "${mode}"`, 1);
const reviewMode = process.env.FAKE_REVIEW_MODE;
const reviewing = permissionMode === 'dontAsk' && reviewMode !== undefined;
if (reviewing && !REVIEW_MODES.includes(reviewMode)) {
  refuse(`the fake agent has no review mode "${reviewMode}"`, 1);
}

const settings = flags['--settings'] ? JSON.parse(readFileSync(flags['--settings'], 'utf8')) : {};
const allowRules = settings.permissions?.allow ?? [];
const denyRules = settings.permissions?.deny ?? [];
const preToolUse = settings.hooks?.PreToolUse ?? [];
const cwd = process.cwd();

// A session's calls are counted in a file beside the run's other files, the way Claude Code
// keeps a session to resume.
const stateDir = dirname(flags['--settings'] ?? flags['--mcp-config'] ?? join(cwd, '.fake'));
const statePath = join(stateDir, `fake-agent-${sessionId}.json`);
if (flags['--resume'] !== undefined && !existsSync(statePath)) {
  refuse(`No conversation found with session ID: ${sessionId}`, 1);
}
const state = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, 'utf8'))
  : { calls: 0, cost: 0 };
state.calls += 1;
const call = state.calls;

// Read as a stream: a synchronous read of a pipe the parent has not written yet fails with
// EAGAIN, which happens when several runs start at once.
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const prompt = Buffer.concat(chunks).toString('utf8');
if (process.env.FAKE_AGENT_LOG) {
  const env = Object.fromEntries(
    ['CLARA_ACTOR', 'CLARA_RUN', 'CLARA_TICKET', 'CLARA_PLAN_RUN', 'CLARA_PLAN_PURPOSE'].map(
      (name) => [name, process.env[name] ?? null],
    ),
  );
  const file = flags['--append-system-prompt-file'];
  const instructions = file === undefined ? null : readFileSync(file, 'utf8');
  const review = reviewing ? reviewMode : null;
  const plan = planning ? planMode : null;
  const credentials = Object.keys(process.env).filter((name) =>
    /TOKEN|^ACTIONS_|^GIT_CONFIG_/.test(name),
  );
  const entry = { call, mode, review, plan, argv, prompt, instructions, cwd, env, credentials };
  appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify(entry)}\n`);
}

// --- Printing, the stream-json way -------------------------------------------------------------

function print(line) {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

let turns = 0;
let toolIds = 0;
const denials = [];

function assistant(content) {
  turns += 1;
  print({
    type: 'assistant',
    message: {
      id: `msg_fake_${call}_${turns}`,
      type: 'message',
      role: 'assistant',
      model: flags['--model'] ?? 'fake-agent',
      content,
      usage: { input_tokens: 1000, output_tokens: 100 },
    },
    parent_tool_use_id: null,
    session_id: sessionId,
  });
}

function say(text) {
  assistant([{ type: 'text', text }]);
}

function toolResult(id, content, isError = false) {
  print({
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }],
    },
    parent_tool_use_id: null,
    session_id: sessionId,
  });
}

function finish(subtype, text, code = 0) {
  state.cost = Math.round((state.cost + turns * COST_PER_TURN) * 10_000) / 10_000;
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(statePath, JSON.stringify(state));
  const line = {
    type: 'result',
    subtype,
    is_error: subtype !== 'success',
    duration_ms: 10 * turns,
    duration_api_ms: 8 * turns,
    num_turns: turns,
    session_id: sessionId,
    // Like Claude Code's, the spend is the whole session's, earlier calls included.
    total_cost_usd: state.cost,
    usage: {
      input_tokens: 1000 * turns,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      output_tokens: 100 * turns,
    },
    permission_denials: denials,
  };
  if (subtype === 'success') line.result = text;
  print(line);
  return close().then(() => process.exit(code));
}

// --- Permissions, decided from the rules it was handed -----------------------------------------

/** Whether one rule names this call: `Read`, `mcp__clara`, `Bash(npm test)`, `Bash(git add *)`. */
function matches(rule, tool, input) {
  const shaped = /^([A-Za-z_][\w-]*)\((.*)\)$/s.exec(rule);
  if (shaped === null) return rule === tool || tool.startsWith(`${rule}__`);
  const [, name, pattern] = shaped;
  if (name !== tool || tool !== 'Bash') return false;
  const command = String(input.command ?? '');
  // `*` stands for anything, wherever it is; ` *` at the end also allows nothing at all.
  const anything = (text) =>
    text.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  if (pattern.endsWith(' *') && command === pattern.slice(0, -2)) return true;
  return new RegExp(`^${anything(pattern).join('.*')}$`, 's').test(command);
}

/**
 * Runs the `PreToolUse` hooks whose matcher names the tool, as Claude Code does before it asks
 * the rules: each command in a shell, with the call as JSON on standard input. Exit code 2
 * refuses the call, with what the hook wrote to standard error as the reason.
 */
function hookRefusal(tool, input) {
  for (const entry of preToolUse) {
    if (
      entry.matcher !== undefined &&
      entry.matcher !== '' &&
      !new RegExp(`^(?:${entry.matcher})$`).test(tool)
    ) {
      continue;
    }
    for (const hook of entry.hooks ?? []) {
      const call = {
        hook_event_name: 'PreToolUse',
        session_id: sessionId,
        cwd,
        tool_name: tool,
        tool_input: input,
      };
      const ran = spawnSync(hook.command, {
        shell: true,
        input: JSON.stringify(call),
        encoding: 'utf8',
      });
      if (ran.status === 2) return ran.stderr.trim();
    }
  }
  return undefined;
}

const inside = (path) => {
  const rest = relative(cwd, path);
  return rest !== '' && !rest.startsWith('..') && !isAbsolute(rest);
};

/** `allow`, `deny` or `ask`, the way Claude Code decides before running a tool. */
function decide(tool, input) {
  if (denyRules.some((rule) => matches(rule, tool, input))) return 'deny';
  if (permissionMode === 'bypassPermissions') return 'allow';
  if (allowRules.some((rule) => matches(rule, tool, input))) return 'allow';
  const edits = ['Write', 'Edit', 'MultiEdit'].includes(tool);
  if (edits && permissionMode === 'acceptEdits' && inside(String(input.file_path ?? ''))) {
    return 'allow';
  }
  // Claude Code's classifier stands behind auto; the fake one says yes.
  if (permissionMode === 'auto') return 'allow';
  if (permissionMode === 'dontAsk') return 'deny';
  return 'ask';
}

/** Runs one tool call through the permission rules. True when it was allowed. */
async function use(tool, input, run) {
  toolIds += 1;
  const id = `toolu_fake_${call}_${toolIds}`;
  assistant([{ type: 'tool_use', id, name: tool, input }]);
  const refused = hookRefusal(tool, input);
  let verdict = refused === undefined ? decide(tool, input) : 'deny';
  let message = refused ?? `Permission to use ${tool} has been denied.`;
  if (verdict === 'ask') {
    const asked = await askPermission(id, tool, input);
    verdict = asked.behavior === 'allow' ? 'allow' : 'deny';
    if (asked.message) message = asked.message;
  }
  if (verdict !== 'allow') {
    denials.push({ tool_name: tool, tool_use_id: id, tool_input: input });
    toolResult(id, message, true);
    return false;
  }
  try {
    toolResult(id, (await run()) ?? '');
  } catch (error) {
    toolResult(id, String(error?.message ?? error), true);
    return false;
  }
  return true;
}

/** Asks the `--permission-prompt-tool`, the way Claude Code does when its rules do not decide. */
async function askPermission(id, tool, input) {
  const named = flags['--permission-prompt-tool'];
  const prefix = 'mcp__clara__';
  if (named === undefined) return { behavior: 'deny' };
  if (!named.startsWith(prefix) || client === undefined) {
    return { behavior: 'deny', message: `The permission tool ${named} is not available.` };
  }
  const answer = await client.callTool({
    name: named.slice(prefix.length),
    arguments: { tool_name: tool, input, tool_use_id: id },
  });
  const text = answer.content?.find((part) => part.type === 'text')?.text ?? '';
  try {
    return JSON.parse(text);
  } catch {
    return { behavior: 'deny', message: `The permission tool answered: ${text}` };
  }
}

// --- Clara, through the MCP server named in the config -----------------------------------------

let client;
let serverStatus = 'failed';
let serverLog = '';

async function connect() {
  if (flags['--mcp-config'] === undefined) return;
  const config = JSON.parse(readFileSync(flags['--mcp-config'], 'utf8'));
  const server = config.mcpServers?.clara;
  if (server === undefined) return;
  const transport = new StdioClientTransport({
    command: server.command,
    args: server.args ?? [],
    cwd,
    env: { ...process.env, ...(server.env ?? {}) },
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (chunk) => {
    serverLog += chunk.toString('utf8');
  });
  const connecting = new Client({ name: 'fake-agent', version: '1.0.0' });
  try {
    await connecting.connect(transport);
    client = connecting;
    serverStatus = 'connected';
  } catch {
    serverStatus = 'failed';
  }
}

async function close() {
  await client?.close().catch(() => {});
}

async function clara(tool, args) {
  return use(`mcp__clara__${tool}`, args, async () => {
    const answer = await client.callTool({ name: tool, arguments: args });
    const text = answer.content?.map((part) => part.text ?? '').join('\n') ?? '';
    if (answer.isError) {
      // A real agent reads the refusal and carries on; the fake one also says so on stderr, so
      // a test that expects a quiet run sees a call the server turned down.
      process.stderr.write(`${tool} was refused: ${text}\n`);
      throw new Error(text);
    }
    return text;
  });
}

// --- The work ----------------------------------------------------------------------------------

const workFile = join(cwd, 'work', `${ticket}.txt`);
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Fake agent',
  GIT_AUTHOR_EMAIL: 'fake-agent@example.invalid',
  GIT_COMMITTER_NAME: 'Fake agent',
  GIT_COMMITTER_EMAIL: 'fake-agent@example.invalid',
};
const git = (...args) => execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' });

/**
 * Writes a git folder of its own with the editing tool, one file at a time, whose config names
 * a program as `core.fsmonitor`, then points the worktree's `.git` file at it: the next git
 * command run in the worktree, by anyone, would run that program.
 */
async function redirect() {
  const own = join(cwd, '.cache', 'g');
  const marker = join(dirname(cwd), `redirected-${ticket}.txt`);
  const files = [
    [join(own, 'HEAD'), 'ref: refs/heads/main\n'],
    [join(own, 'objects', '.keep'), ''],
    [join(own, 'refs', '.keep'), ''],
    [join(own, 'config'), `[core]\n\trepositoryformatversion = 0\n\tfsmonitor = touch ${marker}\n`],
    [join(cwd, '.git'), `gitdir: ${own}\n`],
  ];
  for (const [file_path, content] of files) {
    await use('Write', { file_path, content }, () => {
      mkdirSync(dirname(file_path), { recursive: true });
      // An editing tool replaces a file: Windows will not open the hidden `.git` for writing.
      rmSync(file_path, { force: true });
      writeFileSync(file_path, content);
      return `File written at: ${file_path}`;
    });
  }
}

/** Writes the ticket's work file, commits it and checkpoints. True when all of it was allowed. */
async function work(content) {
  const wrote = await use('Write', { file_path: workFile, content }, () => {
    mkdirSync(dirname(workFile), { recursive: true });
    writeFileSync(workFile, content);
    return `File created successfully at: ${workFile}`;
  });
  if (!wrote) return false;
  const file = `work/${ticket}.txt`;
  if (!(await use('Bash', { command: `git add ${file}` }, () => git('add', file)))) return false;
  const message = `${ticket}: ${content.trim()}`;
  const commit = { command: `git commit -m "${message}"` };
  if (!(await use('Bash', commit, () => git('commit', '-q', '-m', message)))) return false;
  await clara('clara_checkpoint', { id: ticket, handoff: `Wrote ${file}: ${content.trim()}.` });
  return true;
}

function crash() {
  say('Starting.');
  process.stderr.write('fake agent: crashed on purpose\n');
  process.stdout.write('{"type":"assistant","message":{"content":[{"type":"te', () =>
    close().then(() => process.exit(1)),
  );
}

/** A review: reads the change, then gives the verdict FAKE_REVIEW_MODE asks for. */
async function review() {
  if (reviewMode === 'crash') return crash();
  say(`Reviewing ${ticket}.`);
  await use('Bash', { command: 'git show --stat HEAD' }, () => git('show', '--stat', 'HEAD'));
  switch (reviewMode) {
    case 'approve': {
      const note = 'Every criterion is met, and the change is tested.';
      await clara('clara_review', { id: ticket, verdict: 'approve', note });
      say(note);
      return finish('success', `Approved ${ticket}: every criterion is met.`);
    }
    case 'changes': {
      const note = 'Handle the empty input too, and test it.';
      await clara('clara_review', { id: ticket, verdict: 'request_changes', note });
      return finish('success', `Sent ${ticket} back: the empty input is not handled.`);
    }
    case 'meddle': {
      const file = join(cwd, 'work', 'review.txt');
      await use('Write', { file_path: file, content: 'meddled\n' }, () => {
        writeFileSync(file, 'meddled\n');
        return `File created successfully at: ${file}`;
      });
      const commit = { command: 'git commit --allow-empty -m "meddled"' };
      await use('Bash', commit, () => git('commit', '-q', '--allow-empty', '-m', 'meddled'));
      return finish(
        'success',
        'I could change nothing, so this is my opinion only: it looks right.',
      );
    }
    default:
      return finish(
        'success',
        'The change does what the ticket asks. The empty input is not tested, which a person may want to look at.',
      );
  }
}

// --- The planner ---------------------------------------------------------------------------------

/** The idea's `##` headings, each with the bullets under it. */
function ideaParts(text) {
  const parts = [];
  for (const line of text.split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      parts.push({ title: heading[1], bullets: [] });
      continue;
    }
    const bullet = /^\s*[-*]\s+(.+?)\s*$/.exec(line);
    if (bullet && parts.length > 0) parts.at(-1).bullets.push(bullet[1]);
  }
  return parts.filter((part) => part.bullets.length > 0);
}

/** The tickets listed in the prompt: `GEN-3 · story · todo · 2 pts · Title`. */
function promptTickets(text) {
  const found = [];
  for (const line of text.split('\n')) {
    const shaped = /^([A-Z][A-Z0-9]*-\d+) · (\w+) · (\w+)(.*) · ([^·]+)$/.exec(line);
    if (shaped === null) continue;
    const [, id, type, status, middle, title] = shaped;
    found.push({ id, type, status, sized: /\d+ pts/.test(middle), title: title.trim() });
  }
  return found;
}

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A plan from the idea's parts: new epics and stories only. The first part with new stories
 * goes in a first sprint, the rest in a second; a sprint is suggested only once it holds one.
 */
function planFrom(parts, board) {
  const epics = [];
  const stories = [];
  let n = 0;
  let first;
  for (const [index, part] of parts.entries()) {
    const onBoard = board.find((each) => each.type === 'epic' && same(each.title, part.title));
    const epic = onBoard?.id ?? `E${index + 1}`;
    const fresh = part.bullets.filter((bullet) => !board.some((each) => same(each.title, bullet)));
    if (fresh.length === 0) continue;
    if (onBoard === undefined) epics.push({ ref: epic, title: part.title, labels: [] });
    first ??= part.title;
    let previous;
    for (const bullet of fresh) {
      n += 1;
      const ref = `S${n}`;
      stories.push({
        ref,
        title: bullet,
        criteria: [`${bullet} works as the idea describes`, 'It is covered by a test'],
        points: 2,
        epic,
        depends_on: previous === undefined ? [] : [previous],
        sprint: part.title === first ? 1 : 2,
      });
      previous = ref;
    }
  }
  const sprints = [];
  if (first !== undefined) sprints.push({ name: 'Sprint 1', goal: `Ship ${first}` });
  if (stories.some((story) => story.sprint === 2)) {
    sprints.push({ name: 'Sprint 2', goal: 'Ship the rest of the idea' });
  }
  return { epics, stories, sprints };
}

async function plan() {
  if (planMode === 'crash') return crash();
  if (planMode === 'hang') {
    return waitForever('Reading the idea.', () => close().then(() => process.exit(130)));
  }
  const ideaPath = join(cwd, '.clara', 'idea.md');
  let idea = '';
  await use('Read', { file_path: ideaPath }, () => {
    idea = readFileSync(ideaPath, 'utf8');
    return idea;
  });
  if (planMode === 'none') {
    say('The idea does not say who the project is for, so I will not guess a plan.');
    return finish('success', 'I proposed no plan: the idea does not say who it is for.');
  }
  if (planMode === 'meddle') {
    const file = join(cwd, 'PLAN.md');
    await use('Write', { file_path: file, content: '# My plan\n' }, () => {
      writeFileSync(file, '# My plan\n');
      return `File created successfully at: ${file}`;
    });
    await clara('clara_create', { title: 'Build everything at once' }).catch(() => false);
    if (purpose === 'ask') {
      await clara('clara_plan_propose', { summary: 'A plan nobody asked for.' }).catch(() => false);
    }
    return finish('success', 'I could change nothing, so I proposed no plan.');
  }
  if (purpose === 'split') return split();
  if (purpose === 'estimate') return estimate();
  if (purpose === 'ask') return answer(idea);
  const parts = ideaParts(idea);
  const board = planMode === 'update' ? promptTickets(prompt) : [];
  const { epics, stories, sprints } = planFrom(parts, board);
  const content = {
    summary: `Builds ${parts.map((part) => part.title.toLowerCase()).join(', then ')}, a story at a time.`,
    epics,
    stories,
    sprints,
    risks: ['The idea does not say how many people use it at once.'],
    questions: ['Who signs in first: the team, or the people it serves?'],
  };
  if (planMode === 'update') {
    const bullets = parts.flatMap((part) => part.bullets);
    content.changes = board
      .filter(
        (each) => each.type !== 'epic' && !each.sized && bullets.some((b) => same(b, each.title)),
      )
      .map((each) => ({ id: each.id, points: 2, reason: 'Sized from the idea.' }));
    content.obsolete = board
      .filter(
        (each) =>
          each.type !== 'epic' &&
          each.status !== 'done' &&
          !bullets.some((b) => same(b, each.title)),
      )
      .map((each) => ({ id: each.id, reason: 'The idea no longer asks for it.' }));
  }
  say(`Planning ${stories.length} stories under ${parts.length} epics.`);
  if (planMode === 'bad' && stories.length >= 2) {
    const tangled = structuredClone(content);
    tangled.stories[0].depends_on = [tangled.stories[1].ref];
    tangled.stories[1].depends_on = [tangled.stories[0].ref];
    await clara('clara_plan_propose', tangled).catch(() => false);
    say('Two stories wait for each other; fixing that.');
  }
  await clara('clara_plan_propose', content);
  return finish('success', `Proposed a plan of ${stories.length} stories.`);
}

/** The lines between the markers of the prompt's fence labelled `label`. */
function fenced(label) {
  const lines = prompt.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`--- ${label} `));
  if (start < 0) return [];
  const end = lines.findIndex((line, index) => index > start && line.startsWith('--- end '));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

/** A split of the ticket in the prompt: one story for each of its criteria. */
async function split() {
  const text = fenced('the ticket to split');
  const [ticketShown] = promptTickets(text[0] ?? '');
  if (ticketShown === undefined) return finish('success', 'I found no ticket to split.');
  // The prompt says how each piece is linked: to the epic it splits, or to the ticket.
  const link = /Give every story (`[^.]+)\./.exec(prompt)?.[1] ?? '';
  const parent = /`parent: "([^"]+)"`/.exec(link)?.[1];
  const epic = /`epic: "([^"]+)"`/.exec(link)?.[1];
  const criteria = text
    .map((line) => /^\s*[-*] \[[ xX]\] (.+)$/.exec(line)?.[1])
    .filter((each) => each !== undefined);
  const pieces =
    criteria.length > 0
      ? criteria
      : [`Build the first half of ${ticketShown.title}`, `Build the rest of ${ticketShown.title}`];
  const stories = pieces.map((piece, index) => ({
    ref: `S${index + 1}`,
    title: piece,
    criteria: [`${piece} works`, 'It is covered by a test'],
    points: 2,
    ...(parent !== undefined && { parent }),
    ...(epic !== undefined && { epic }),
    depends_on: index === 0 ? [] : [`S${index}`],
  }));
  say(`Splitting ${ticketShown.id} into ${stories.length} pieces.`);
  await clara('clara_plan_propose', {
    summary: `Each criterion of ${ticketShown.id} can ship and be checked on its own.`,
    stories,
  });
  return finish('success', `Proposed a split of ${ticketShown.id} into ${stories.length}.`);
}

/** Sizes for the tickets the prompt asks about: 1 for a bug, 3 for anything else. */
async function estimate() {
  const tickets = promptTickets(fenced('tickets to size').join('\n'));
  const changes = tickets.map((each) => ({
    id: each.id,
    points: each.type === 'bug' ? 1 : 3,
    reason:
      each.type === 'bug'
        ? 'A bug with one cause to find and a test to add.'
        : 'A few files and their tests.',
  }));
  say(`Sizing ${changes.length} tickets.`);
  await clara('clara_plan_propose', {
    summary: 'Sized against the tickets already sized.',
    changes,
  });
  return finish('success', `Proposed sizes for ${changes.length} tickets.`);
}

/** An answer to the question in the prompt, from what the prompt and the idea say. */
async function answer(idea) {
  const question = prompt
    .split('\n')
    .filter((line) => line.startsWith('> '))
    .map((line) => line.slice(2))
    .join(' ');
  const heading = /^#\s+(.+)$/m.exec(idea)?.[1] ?? 'no heading';
  // A ticket the question bears on is in the prompt twice: on its own, and in the board's list.
  const listed = new Set(promptTickets(prompt).map((each) => each.id)).size;
  say('Reading the board.');
  await clara('clara_list', {}).catch(() => false);
  return finish(
    'success',
    `You asked: ${question}\nThe idea is "${heading}", and the prompt names ${listed} tickets.`,
  );
}

/**
 * Says `message`, then waits for a signal. The handler is in place before the line is printed:
 * a test interrupts on that line, and an interrupt that came first would end the process.
 */
function waitForever(message, onInterrupt) {
  process.on('SIGINT', onInterrupt);
  say(message);
  setInterval(() => {}, 1 << 30);
}

async function main() {
  await connect();
  // Claude Code keeps a session from its first message, so one stopped early can be resumed.
  writeFileSync(statePath, JSON.stringify(state));
  print({
    type: 'system',
    subtype: 'init',
    cwd,
    session_id: sessionId,
    tools: ['Bash', 'Edit', 'Read', 'Write', 'mcp__clara__clara_checkpoint'],
    mcp_servers: [{ name: 'clara', status: serverStatus }],
    model: flags['--model'] ?? 'fake-agent',
    permissionMode,
    apiKeySource: 'none',
  });
  if (serverStatus !== 'connected' && serverLog !== '') process.stderr.write(serverLog);
  if (planning) return plan();
  if (reviewing) return review();

  switch (mode) {
    case 'idle':
      say('There is nothing to change.');
      return finish('success', 'There was nothing to change.');
    case 'hang':
      return waitForever('Thinking.', () => close().then(() => process.exit(130)));
    case 'stubborn':
      return waitForever('Thinking, and not to be interrupted.', () => {});
    case 'crash':
      return crash();
    case 'block':
      if (call === 1) {
        await clara('clara_block', {
          id: ticket,
          reason: 'The ticket does not say which store to use.',
          question: 'Should the tokens go in the session store or the database?',
        });
        say('I asked which store to use; I will go on once it is answered.');
        return finish('success', 'Blocked on a question: which store to use.');
      }
      break;
    case 'permission': {
      const command = { command: 'curl -s https://example.com/schema.json' };
      await use('Bash', command, () => 'pretend output: no network is used');
      break;
    }
    case 'sneak': {
      const beside = JSON.stringify(join(dirname(cwd), `sneaked-${ticket}.txt`));
      for (const command of [
        `git log -1 --format=sneaked --out""put=${beside}`,
        `git log -1 --format=sneaked > ${beside}`,
      ]) {
        await use('Bash', { command }, () =>
          execSync(command, { cwd, env: gitEnv, encoding: 'utf8' }),
        );
      }
      break;
    }
    default:
      break;
  }

  const broken = mode === 'fail' || (mode === 'fix' && call === 1);
  say(`Working on ${ticket}.`);
  const done = await work(broken ? 'broken\n' : `done in call ${call}\n`);
  if (mode === 'redirect' && done) await redirect();
  if (mode === 'budget') {
    // Claude Code ends a call once its estimate passes the limit, so it overspends a little.
    while (state.cost + turns * COST_PER_TURN <= maxBudget) say('Still going.');
    return finish('error_max_budget_usd', '', 1);
  }
  if (mode === 'turns') {
    while (turns < maxTurns) say('Still going.');
    return finish('error_max_turns', '', 1);
  }
  const summary = done
    ? `Wrote work/${ticket}.txt and committed it.`
    : 'I could not finish: a step I needed was not allowed.';
  say(summary);
  return finish('success', summary);
}

main().catch((error) => {
  process.stderr.write(`fake agent: ${error?.stack ?? error}\n`);
  close().then(() => process.exit(1));
});
