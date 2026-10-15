/**
 * The conformance suite's own checks must catch what they claim to: a tool whose input
 * disagrees with its operations, and a server message that breaks the protocol. Each is shown
 * a real tool or a real exchange, then a doctored one.
 */
import type { JSONRPCMessage, Tool } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOOLS, type ToolSpec } from '../../../mcp/tools.js';
import {
  Recorder,
  schemaDisagreements,
  schemaInvalid,
  specIssues,
  trafficProblems,
} from '../../conformance/mcp.js';
import { httpClient, type McpConnection } from '../../helpers/mcp.js';

let mcp: McpConnection;
let listed: Tool[];

beforeAll(async () => {
  mcp = await httpClient({
    session: () => {
      throw new Error('listing tools reads no board');
    },
  });
  listed = (await mcp.client.listTools()).tools;
});

afterAll(async () => {
  await mcp.close();
});

function tool(name: string): { advertised: Tool['inputSchema']; spec: ToolSpec } {
  const advertised = listed.find((candidate) => candidate.name === name)?.inputSchema;
  const spec = TOOLS.find((candidate) => candidate.name === name);
  if (advertised === undefined || spec === undefined) throw new Error(`no tool ${name}`);
  return { advertised: structuredClone(advertised), spec };
}

type Fields = Record<string, Record<string, unknown>>;

/** The tool's advertised input, changed by `change`. */
function doctored(name: string, change: (fields: Fields, schema: Tool['inputSchema']) => void) {
  const { advertised, spec } = tool(name);
  change(advertised.properties as Fields, advertised);
  return schemaDisagreements(advertised, spec);
}

describe('schemaDisagreements', () => {
  it('finds none in the tools Clara serves, each of which compiles', () => {
    expect(listed.map((candidate) => candidate.name)).toEqual(TOOLS.map((spec) => spec.name));
    for (const { name } of TOOLS) {
      const { advertised, spec } = tool(name);
      expect(schemaInvalid(advertised), name).toBeUndefined();
      expect(schemaDisagreements(advertised, spec), name).toEqual([]);
    }
  });

  it('finds a field the operation does not take, or one it needs that is missing or optional', () => {
    expect(doctored('clara_get', (fields) => (fields.colour = { type: 'string' }))).toEqual([
      'clara_get offers colour, which ticket.get does not take',
    ]);
    expect(doctored('clara_get', (fields) => delete fields.id)).toEqual([
      'clara_get does not offer id, which ticket.get needs',
    ]);
    expect(doctored('clara_get', (_, schema) => (schema.required = []))).toEqual([
      'clara_get leaves id optional, but ticket.get needs it',
    ]);
    expect(doctored('clara_get', (_, schema) => delete schema.additionalProperties)).toEqual([
      'clara_get accepts fields it does not name, and its operations refuse them',
    ]);
  });

  it('finds a field checked more loosely than the operation checks it', () => {
    expect(
      doctored('clara_create', (fields) => (fields.status = { type: 'string', enum: ['done'] })),
    ).toEqual([
      'clara_create.status for ticket.create: offers ["done"], but the operation takes ["backlog","todo"]',
    ]);
    expect(
      doctored('clara_review', (fields) => {
        if (fields.note !== undefined) fields.note.maxLength = 100_000;
      }).join('\n'),
    ).toMatch(
      /^clara_review\.note for ticket\.approve: maxLength is 100000, but the operation's is \d+$/m,
    );
    expect(
      doctored('clara_update', (fields) => {
        if (fields.labels !== undefined) fields.labels.items = { type: 'string' };
      }).join('\n'),
    ).toMatch(
      /clara_update\.labels for ticket\.update\[\]: pattern is nothing, but the operation.s is "\^/,
    );
    expect(doctored('clara_get', (fields) => (fields.id = { type: 'number' })).join('\n')).toMatch(
      /clara_get\.id for ticket\.get: type is "number", but the operation's is "string"/,
    );
  });

  it('accepts a field checked more narrowly, which every operation still takes', () => {
    expect(
      doctored('clara_create', (fields) => {
        if (fields.status !== undefined) fields.status.enum = ['todo'];
        if (fields.title !== undefined) fields.title.maxLength = 80;
      }),
    ).toEqual([]);
  });

  it('keeps actor for the agent: offered, optional, and never an operation field', () => {
    expect(doctored('clara_next', (fields) => delete fields.actor)).toEqual([
      'clara_next takes no actor',
    ]);
    expect(doctored('clara_next', (_, schema) => (schema.required = ['actor']))).toEqual([
      'clara_next requires an actor',
    ]);
  });

  it('holds a tool that reads its own field to offering it', () => {
    expect(doctored('clara_review', (fields) => delete fields.verdict)).toEqual([
      'clara_review does not offer its own verdict',
    ]);
  });
});

describe('trafficProblems', () => {
  const quiet = { start: async () => {}, send: async () => {}, close: async () => {} };

  function exchange(sent: unknown[], received: unknown[]): string[] {
    const recorder = new Recorder(quiet);
    recorder.sent.push(...(sent as JSONRPCMessage[]));
    recorder.received.push(...(received as JSONRPCMessage[]));
    return trafficProblems(recorder);
  }

  const ask = (id: number, method: string) => ({ jsonrpc: '2.0', id, method, params: {} });
  const tools = { tools: [{ name: 'clara_next', inputSchema: { type: 'object' } }] };

  it('passes an exchange that keeps to the protocol', () => {
    expect(
      exchange(
        [ask(1, 'tools/list'), ask(2, 'tools/call')],
        [
          { jsonrpc: '2.0', id: 1, result: tools },
          { jsonrpc: '2.0', id: 2, error: { code: -32602, message: 'Unknown tool' } },
        ],
      ),
    ).toEqual([]);
  });

  it('finds an answer that is not the answer to its request', () => {
    const problems = exchange(
      [ask(1, 'tools/list')],
      [{ jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'clara_next' }] } }],
    );
    expect(problems.join('\n')).toMatch(/^tools\/list: ListToolsResult at tools\.0\.inputSchema/);
    expect(
      exchange(
        [ask(1, 'resources/read')],
        [{ jsonrpc: '2.0', id: 1, result: { contents: 'the idea' } }],
      ).join('\n'),
    ).toMatch(/^resources\/read: ReadResourceResult at contents/);
  });

  it('finds a request left unanswered, an answer nobody asked for, and a request from the server', () => {
    expect(exchange([ask(1, 'tools/list')], [])).toEqual([
      'tools/list (request 1) was never answered',
    ]);
    expect(exchange([], [{ jsonrpc: '2.0', id: 9, result: {} }])).toEqual([
      'an answer to nothing that was asked',
    ]);
    expect(exchange([], [ask(3, 'sampling/createMessage')])).toEqual([
      'the server asked the client for sampling/createMessage',
    ]);
  });

  it('finds a message that is not JSON-RPC', () => {
    expect(exchange([], [{ jsonrpc: '1.0', id: 1, result: {} }]).join('\n')).toMatch(
      /JSONRPCMessage/,
    );
  });
});

describe('specIssues', () => {
  it('says where a value breaks the protocol type', () => {
    expect(specIssues('CallToolResult', { content: [{ type: 'text', text: 'ok' }] })).toEqual([]);
    expect(specIssues('CallToolResult', { content: [{ type: 'text' }] }).join('\n')).toMatch(
      /^CallToolResult at content\.0/,
    );
  });
});
