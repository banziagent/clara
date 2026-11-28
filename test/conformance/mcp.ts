/**
 * The MCP conformance suite (E, D5). The official client drives Clara's server the way an
 * agent does: it connects, lists and calls every tool, reads every resource and gets every
 * prompt. Every message the server sends is then held to the protocol's own schemas, and
 * every tool's input to the operations it runs, so a tool can never offer a field, a value
 * or a choice that its operation refuses. Each transport runs the same suite.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  type Client,
  type JSONRPCMessage,
  type SpecTypeName,
  specTypeSchemas,
  type Tool,
  type Transport,
  type TransportSendOptions,
} from '@modelcontextprotocol/client';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { inputJsonSchema } from '../../library/ops/schema.js';
import { INSTRUCTIONS } from '../../mcp/server.js';
import { TOOLS, type ToolSpec } from '../../mcp/tools.js';
import { cliSession } from '../helpers/cli.js';
import { call } from '../helpers/mcp.js';

type Schema = Record<string, unknown>;

/** A transport that keeps every message, both ways, for the suite to check afterwards. */
export class Recorder implements Transport {
  readonly sent: JSONRPCMessage[] = [];
  readonly received: JSONRPCMessage[] = [];
  onclose?: Transport['onclose'];
  onerror?: Transport['onerror'];
  onmessage?: Transport['onmessage'];

  constructor(private readonly inner: Transport) {
    inner.onmessage = (message, extra) => {
      this.received.push(message);
      this.onmessage?.(message, extra);
    };
    inner.onclose = () => this.onclose?.();
    inner.onerror = (error) => this.onerror?.(error);
  }

  get sessionId(): string | undefined {
    return this.inner.sessionId;
  }

  get hasPerRequestStream(): boolean | undefined {
    return this.inner.hasPerRequestStream;
  }

  setProtocolVersion(version: string): void {
    this.inner.setProtocolVersion?.(version);
  }

  setSupportedProtocolVersions(versions: string[]): void {
    this.inner.setSupportedProtocolVersions?.(versions);
  }

  start(): Promise<void> {
    return this.inner.start();
  }

  async send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
    this.sent.push(message);
    await this.inner.send(message, options);
  }

  close(): Promise<void> {
    return this.inner.close();
  }
}

/** What each request is answered with, by the protocol's own name for it. */
const RESULTS: Readonly<Record<string, SpecTypeName>> = {
  initialize: 'InitializeResult',
  'server/discover': 'DiscoverResult',
  ping: 'EmptyResult',
  'tools/list': 'ListToolsResult',
  'tools/call': 'CallToolResult',
  'resources/list': 'ListResourcesResult',
  'resources/templates/list': 'ListResourceTemplatesResult',
  'resources/read': 'ReadResourceResult',
  'prompts/list': 'ListPromptsResult',
  'prompts/get': 'GetPromptResult',
};

function json(value: unknown): string {
  return JSON.stringify(value) ?? 'nothing';
}

/** Why `value` is not a `type` of the protocol: nothing when it is one. */
export function specIssues(type: SpecTypeName, value: unknown): string[] {
  const result = specTypeSchemas[type]['~standard'].validate(value);
  if (result instanceof Promise) throw new Error(`${type} validates asynchronously`);
  return (result.issues ?? []).map((issue) => {
    const path = (issue.path ?? [])
      .map((part) => (typeof part === 'object' ? String(part.key) : String(part)))
      .join('.');
    return `${type}${path === '' ? '' : ` at ${path}`}: ${issue.message}`;
  });
}

/**
 * Everything wrong with the conversation a recorder kept: a message that is not JSON-RPC, an
 * answer that is not the protocol's answer to its request, a request left unanswered, or a
 * request from the server, which Clara never makes.
 */
export function trafficProblems(recorder: Recorder): string[] {
  const asked = new Map<string | number, string>();
  for (const message of recorder.sent) {
    if ('method' in message && 'id' in message) asked.set(message.id, message.method);
  }
  const problems: string[] = [];
  const answered = new Set<string | number>();
  for (const message of recorder.received) {
    const malformed = specIssues('JSONRPCMessage', message);
    if (malformed.length > 0) {
      problems.push(`${json(message).slice(0, 200)}: ${malformed.join('; ')}`);
    } else if ('method' in message) {
      if ('id' in message) problems.push(`the server asked the client for ${message.method}`);
      else problems.push(...specIssues('ServerNotification', message));
    } else if ('result' in message) {
      answered.add(message.id);
      const method = asked.get(message.id);
      const type = method === undefined ? undefined : RESULTS[method];
      if (type === undefined) problems.push(`an answer to ${method ?? 'nothing that was asked'}`);
      else problems.push(...specIssues(type, message.result).map((issue) => `${method}: ${issue}`));
    } else if ('error' in message) {
      if (message.id !== undefined) answered.add(message.id);
      problems.push(...specIssues('JSONRPCErrorResponse', message));
    }
  }
  for (const [id, method] of asked) {
    if (!answered.has(id)) problems.push(`${method} (request ${id}) was never answered`);
  }
  return problems;
}

/** Keywords that set a floor: the tool's floor may be higher than the operation's, never lower. */
const FLOORS = ['minLength', 'minimum', 'exclusiveMinimum', 'minItems'];
/** Keywords that set a ceiling: the tool's may be lower, never higher. */
const CEILINGS = ['maxLength', 'maximum', 'exclusiveMaximum', 'maxItems'];
/** Words for a person, which change nothing about what is accepted. */
const WORDS = ['description', 'title', 'examples'];

/**
 * Why a value the tool accepts for one field might be refused by the operation: nothing when
 * every value the tool's schema allows, the operation's allows too. A keyword this does not
 * know must be the same on both sides.
 */
function looser(path: string, tool: Schema, op: Schema): string[] {
  const problems: string[] = [];
  for (const [key, want] of Object.entries(op)) {
    const got = tool[key];
    if (WORDS.includes(key) || key === 'default') continue;
    if (FLOORS.includes(key)) {
      if (typeof got !== 'number' || got < (want as number)) {
        problems.push(`${path}: ${key} is ${json(got)}, but the operation's is ${json(want)}`);
      }
    } else if (CEILINGS.includes(key)) {
      if (typeof got !== 'number' || got > (want as number)) {
        problems.push(`${path}: ${key} is ${json(got)}, but the operation's is ${json(want)}`);
      }
    } else if (key === 'enum') {
      const allowed = want as unknown[];
      const offered = Array.isArray(got) ? got : [];
      const extra = offered.filter((value) => !allowed.some((a) => isDeepStrictEqual(a, value)));
      if (!Array.isArray(got) || extra.length > 0) {
        problems.push(`${path}: offers ${json(got)}, but the operation takes ${json(want)}`);
      }
    } else if (key === 'items' && typeof got === 'object' && got !== null) {
      problems.push(...looser(`${path}[]`, got as Schema, want as Schema));
    } else if (!isDeepStrictEqual(got, want)) {
      problems.push(`${path}: ${key} is ${json(got)}, but the operation's is ${json(want)}`);
    }
  }
  if ('default' in tool && !isDeepStrictEqual(tool.default, op.default)) {
    problems.push(
      `${path}: promises the default ${json(tool.default)}, but the operation's is ${json(op.default)}`,
    );
  }
  return problems;
}

/**
 * Where a tool's input, as a client sees it, disagrees with the operations the tool runs: a
 * field an operation does not take or checks more narrowly, a field it needs that the tool
 * does not offer or leaves optional, or a field named `actor`, which the server keeps for the
 * agent's name. Nothing when they agree.
 */
export function schemaDisagreements(advertised: Tool['inputSchema'], spec: ToolSpec): string[] {
  const name = spec.name;
  const fields = (advertised.properties ?? {}) as Record<string, Schema>;
  const required = new Set(advertised.required ?? []);
  const problems: string[] = [];
  if (advertised.type !== 'object') problems.push(`${name}: its input is not an object`);
  if (advertised.additionalProperties !== false) {
    problems.push(`${name} accepts fields it does not name, and its operations refuse them`);
  }
  if (fields.actor?.type !== 'string') problems.push(`${name} takes no actor`);
  if (required.has('actor')) problems.push(`${name} requires an actor`);
  const own = spec.own ?? [];
  for (const field of own) {
    if (fields[field] === undefined) problems.push(`${name} does not offer its own ${field}`);
  }
  const passed = Object.keys(fields).filter((key) => key !== 'actor' && !own.includes(key));
  // A tool that passes nothing on gives its operations input of its own.
  const receivers = passed.length === 0 && spec.input !== undefined ? [] : spec.operations;
  for (const op of receivers) {
    const schema = inputJsonSchema(op);
    const takes = schema.properties ?? {};
    if (takes.actor !== undefined) {
      problems.push(`${name}: ${op.name} takes a field named actor, which names the agent here`);
    }
    for (const key of passed) {
      const field = takes[key];
      if (field === undefined)
        problems.push(`${name} offers ${key}, which ${op.name} does not take`);
      else problems.push(...looser(`${name}.${key} for ${op.name}`, fields[key] ?? {}, field));
    }
    for (const key of schema.required ?? []) {
      if (fields[key] === undefined) {
        problems.push(`${name} does not offer ${key}, which ${op.name} needs`);
      } else if (receivers.length === 1 && !required.has(key)) {
        problems.push(`${name} leaves ${key} optional, but ${op.name} needs it`);
      }
    }
  }
  return problems;
}

/** Why a tool's input is not a JSON Schema a client can compile: nothing when it is one. */
export function schemaInvalid(schema: Schema): string | undefined {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  try {
    ajv.compile(schema);
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}

/** One connection the suite drives, and what it recorded. */
export interface McpSession {
  client: Client;
  recorder: Recorder;
  /** What the server wrote for a person while it ran. */
  stderr(): string;
  close(): Promise<void>;
}

export interface McpHarness {
  /** The official client, named `client`, on Clara serving the board in `dir`. */
  connect(dir: string, client: string): Promise<McpSession>;
}

/**
 * A board with a little of everything: an idea, a running sprint, a ticket ready, one waiting
 * for it, one in the backlog, and an agent named to review.
 */
async function board() {
  const s = cliSession();
  await s.ok(['init', '--yes', '--key', 'GEN', '--name', 'Genesis']);
  await s.ok(['add', 'Store sign-in tokens', '--status', 'todo', '-p', 'p1', '--points', '2']);
  await s.ok(['add', 'Send sign-in links', '--status', 'todo', '--depends-on', '1']);
  await s.ok(['add', 'Write the onboarding guide', '--status', 'backlog']);
  await s.ok(['sprint', 'create', 'Sign-in week', '--goal', 'People can sign in by email']);
  await s.ok(['sprint', 'start', '1']);
  await s.ok(['edit', '1', '--sprint', '1']);
  await s.ok(['edit', '2', '--sprint', '1']);
  await s.ok(['config', 'review.mode', 'agent']);
  await s.ok(['config', 'review.reviewer', 'codex']);
  writeFileSync(
    join(s.dir, '.clara', 'idea.md'),
    '# Genesis\n\nPeople sign in with a link sent by email. No passwords.\n',
  );
  return s;
}

/** The text of each content block of a resource. */
function texts(contents: readonly Record<string, unknown>[]): string {
  return contents.map((content) => String(content.text ?? '')).join('\n');
}

export function mcpConformance(name: string, harness: McpHarness): void {
  // Over stdio this starts `clara mcp` twice from source (the agent, then its reviewer), and each
  // start compiles Clara afresh: a second or so here, seven or more on a Windows runner.
  describe(`MCP conformance: ${name}`, { timeout: 60_000 }, () => {
    it('connects, works the board through every tool, resource and prompt, and keeps to the protocol', async () => {
      const s = await board();
      const mcp = await harness.connect(s.dir, 'claude-code');
      const c = mcp.client;

      // Who it is, and what it offers.
      expect(c.getServerVersion()?.name).toBe('clara');
      expect(c.getInstructions()).toBe(INSTRUCTIONS);
      const capabilities = c.getServerCapabilities();
      for (const offered of ['tools', 'resources', 'prompts'] as const) {
        expect(capabilities?.[offered], offered).toBeDefined();
      }

      // Every tool, as the client sees it, compiles and agrees with its operations.
      const { tools } = await c.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(TOOLS.map((tool) => tool.name));
      for (const tool of tools) {
        const spec = TOOLS.find((candidate) => candidate.name === tool.name) as ToolSpec;
        expect(schemaInvalid(tool.inputSchema), tool.name).toBeUndefined();
        expect(schemaDisagreements(tool.inputSchema, spec), tool.name).toEqual([]);
        expect(tool.annotations?.destructiveHint, tool.name).toBe(
          ['clara_update', 'clara_checkpoint', 'clara_brain'].includes(tool.name),
        );
      }

      // The loop, as an agent works it, through every tool.
      const ok = async (tool: string, args: Record<string, unknown> = {}) => {
        const answer = await call(c, tool, args);
        expect(answer.isError, `${tool}: ${answer.text}`).toBe(false);
        return answer.text;
      };
      expect(await ok('clara_project')).toContain('# Genesis (GEN)');
      expect(await ok('clara_next')).toContain('GEN-1');
      expect(await ok('clara_list', { query: 'is:open' })).toContain('3 tickets match.');
      expect(await ok('clara_get', { id: 'GEN-2' })).toContain('Send sign-in links');
      expect(
        await ok('clara_create', { title: 'Rotate the signing keys', status: 'todo' }),
      ).toContain('GEN-4');
      await ok('clara_update', { id: 'GEN-4', points: 3, labels: ['auth'] });
      await ok('clara_claim', { id: 'GEN-4' });
      await ok('clara_release', { id: 'GEN-4', note: 'The tokens come first.' });
      expect(await ok('clara_claim', { id: 'GEN-1' })).toContain('You hold GEN-1 now.');
      expect(await ok('clara_context', { id: 'GEN-1' })).toContain('held by agent:claude');
      await ok('clara_checkpoint', { id: 'GEN-1', handoff: 'The tokens table exists.' });
      await ok('clara_comment', { id: 'GEN-1', text: 'Tokens live in SQLite.' });
      await ok('clara_block', {
        id: 'GEN-1',
        reason: 'The expiry is not decided',
        question: 'How long should a sign-in link last?',
      });
      await s.ok(['answer', '1', 'Fifteen minutes']);
      await ok('clara_complete', {
        id: 'GEN-1',
        summary: 'Tokens expire after fifteen minutes; covered by the token tests.',
        commit: '3f9c2a1',
      });
      // The board's reviewer is codex: another agent, on its own connection, never the one
      // that did the work. Claude cannot pass for it by naming it in the call.
      const posing = await call(c, 'clara_review', {
        id: 'GEN-1',
        verdict: 'approve',
        actor: 'codex',
      });
      expect(posing.isError).toBe(true);
      expect(posing.text).toContain('This client is claude, so its calls act as agent:claude');
      const reviewer = await harness.connect(s.dir, 'codex-mcp-client');
      const approved = await call(reviewer.client, 'clara_review', {
        id: 'GEN-1',
        verdict: 'approve',
      });
      expect(approved.text).toContain('Approved GEN-1.');
      expect(trafficProblems(reviewer.recorder)).toEqual([]);
      await reviewer.close();
      expect(await ok('clara_sprint')).toContain('Sign-in week');
      expect(await ok('clara_standup')).toContain('GEN-1');
      expect(
        await ok('clara_brain', {
          action: 'propose',
          kind: 'playbook',
          title: 'Expire sign-in links',
          text: 'Sign-in tokens expire after fifteen minutes; the expiry lives in `TOKEN_TTL` and its test.',
          labels: ['auth'],
          tickets: ['GEN-1'],
        }),
      ).toContain('as a draft, in .clara/playbooks/');
      const proposed = await ok('clara_plan_propose', {
        summary: 'Builds the account page on top of sign-in.',
        epics: [{ ref: 'E1', title: 'Accounts' }],
        stories: [
          {
            ref: 'S1',
            title: 'Show the account page',
            epic: 'E1',
            points: 2,
            depends_on: ['GEN-1'],
            criteria: ['A signed-in person sees their email on /account'],
          },
        ],
      });
      expect(proposed).toMatch(/^Proposed plan [0-9A-Z]{26}: 1 epic, 1 story/);
      expect(proposed).toContain('do not create its tickets yourself');
      // The planning chat runs the board once the person says so, and the log keeps their words.
      const unasked = await call(c, 'clara_schedule', { action: 'apply_plan' });
      expect(unasked.isError).toBe(true);
      expect(unasked.text).toContain('An agent applies a plan only when a person said to.');
      expect(await ok('clara_schedule', { action: 'apply_plan', said: 'Yes, apply it.' })).toMatch(
        /^Applied plan [0-9A-Z]{26}: 2 tickets made/,
      );
      expect(
        await ok('clara_schedule', {
          action: 'move',
          ticket: 'GEN-3',
          to: 'todo',
          why: 'The guide is next week.',
        }),
      ).toContain('Moved GEN-3');
      expect(
        (await call(c, 'clara_schedule', { action: 'move', ticket: 'GEN-2', to: 'done' })).isError,
      ).toBe(true);
      expect(await ok('clara_schedule', { action: 'create_sprint', name: 'Accounts' })).toContain(
        'Made S2: Accounts, in planning.',
      );
      expect(
        await ok('clara_schedule', { action: 'close_sprint', sprint: 'S1', into: 'S2' }),
      ).toContain('Closed S1.');
      expect(await ok('clara_schedule', { action: 'start_sprint', sprint: 'S2' })).toContain(
        'S2 is active.',
      );
      // The second brain: a chat writes what it settled, then finds and reads it back.
      expect(
        await ok('clara_brain', {
          action: 'write',
          path: 'conversations/sign-in-links.md',
          text: '# Sign-in links\n\nLinks last fifteen minutes. See [[GEN-2]].\n',
        }),
      ).toContain('Wrote .clara/conversations/sign-in-links.md');
      expect(await ok('clara_brain', { action: 'search', query: 'fifteen minutes' })).toContain(
        'conversations/sign-in-links.md',
      );
      expect(
        await ok('clara_brain', { action: 'read', path: 'conversations/sign-in-links.md' }),
      ).toContain('Links to: tickets/GEN-2');
      expect(await ok('clara_brain', { action: 'map' })).toContain(
        'conversations/sign-in-links.md',
      );
      // The wiki's loop: lint says what to fix, index writes the catalogue a chat reads first.
      expect(await ok('clara_brain', { action: 'lint' })).toMatch(/to fix|in order/);
      expect(await ok('clara_brain', { action: 'index' })).toContain('Wrote .clara/index.md');
      expect(await ok('clara_brain', { action: 'read', path: 'index' })).toContain(
        '[[conversations/sign-in-links|Sign-in links]]',
      );
      const called = new Set(
        mcp.recorder.sent.flatMap((message) =>
          'method' in message && message.method === 'tools/call'
            ? [String((message.params as { name: string }).name)]
            : [],
        ),
      );
      expect([...called].sort()).toEqual(TOOLS.map((tool) => tool.name).sort());

      // Refusals are answers the agent can act on, never protocol errors.
      expect((await call(c, 'clara_claim', { id: 'GEN-1' })).isError).toBe(true);
      expect((await call(c, 'clara_get', {})).isError).toBe(true);
      expect((await call(c, 'clara_get', { id: 'GEN-1', colour: 'red' })).isError).toBe(true);

      // Every resource.
      const { resources } = await c.listResources();
      const uris = resources.map((resource) => resource.uri);
      expect(uris).toEqual(
        expect.arrayContaining(['clara://idea', 'clara://guide', 'clara://ticket/GEN-2']),
      );
      expect(uris).not.toContain('clara://ticket/GEN-1');
      const { resourceTemplates } = await c.listResourceTemplates();
      expect(resourceTemplates.map((template) => template.uriTemplate)).toEqual([
        'clara://ticket/{id}',
      ]);
      expect(texts((await c.readResource({ uri: 'clara://idea' })).contents)).toContain(
        'No passwords.',
      );
      expect(texts((await c.readResource({ uri: 'clara://guide' })).contents)).toContain(
        '## The working agreement',
      );
      expect(texts((await c.readResource({ uri: 'clara://ticket/GEN-1' })).contents)).toContain(
        'The tokens table exists.',
      );
      await expect(c.readResource({ uri: 'clara://ticket/GEN-99' })).rejects.toThrow(/NOT_FOUND/);

      // Every prompt, with its arguments and without.
      const { prompts } = await c.listPrompts();
      expect(prompts.map((prompt) => prompt.name)).toEqual(['plan', 'standup', 'review', 'retro']);
      const given: Record<string, Record<string, string>> = {
        plan: { goal: 'Sign out everywhere' },
        review: { id: 'GEN-1' },
        retro: { sprint: 'S1' },
      };
      for (const prompt of prompts) {
        const got = await c.getPrompt({ name: prompt.name, arguments: given[prompt.name] ?? {} });
        expect(got.messages.length, prompt.name).toBeGreaterThan(0);
      }
      await expect(c.getPrompt({ name: 'review', arguments: {} })).rejects.toThrow();

      // Everything the server said keeps to the protocol, and nothing went to its stderr.
      expect(trafficProblems(mcp.recorder)).toEqual([]);
      expect(mcp.stderr()).toBe('');
      await mcp.close();
    });
  });
}
