/**
 * The official MCP client on Clara, the way an agent meets it: over stdio through
 * `clara mcp` itself, in this process, or over HTTP through the SDK's request handler.
 */
import { PassThrough, type Readable, type Writable } from 'node:stream';
import {
  Client,
  type JSONRPCMessage,
  ReadBuffer,
  StreamableHTTPClientTransport,
  serializeMessage,
  type Transport,
} from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { type CliIO, run } from '../../cli/run.js';
import { type ClaraServerOptions, createServer } from '../../mcp/server.js';

/** The client's half of a stdio connection, on streams instead of a child process. */
class StreamTransport implements Transport {
  onclose?: (() => void) | undefined;
  onerror?: ((error: Error) => void) | undefined;
  onmessage?: (<T extends JSONRPCMessage>(message: T) => void) | undefined;
  private readonly buffer = new ReadBuffer();

  constructor(
    private readonly input: Readable,
    private readonly output: Writable,
  ) {}

  async start(): Promise<void> {
    this.input.on('data', (chunk: Buffer) => {
      this.buffer.append(chunk);
      for (;;) {
        let message: JSONRPCMessage | null;
        try {
          message = this.buffer.readMessage();
        } catch (error) {
          this.onerror?.(error as Error);
          continue;
        }
        if (message === null) break;
        this.onmessage?.(message);
      }
    });
  }

  async send(message: JSONRPCMessage): Promise<void> {
    this.output.write(serializeMessage(message));
  }

  async close(): Promise<void> {
    this.output.end();
    this.onclose?.();
  }
}

export interface McpConnection {
  client: Client;
  /** What the server wrote for a person on standard error. */
  stderr(): string;
  /** Hangs up, and resolves with the exit code of `clara mcp`. */
  close(): Promise<number>;
}

export interface StdioOptions {
  /** The folder `clara mcp` starts in. */
  cwd: string;
  /** Words after `clara`: `['mcp']` unless a test adds global flags. */
  args?: string[];
  env?: Record<string, string | undefined>;
  /** The name the client gives itself. */
  client?: string;
}

/** Runs `clara mcp` in this process and connects the official client to its stdio. */
export async function stdioClient(options: StdioOptions): Promise<McpConnection> {
  const toServer = new PassThrough();
  const fromServer = new PassThrough();
  let err = '';
  const io: CliIO = {
    stdout: () => {
      throw new Error('clara mcp wrote to stdout outside the protocol');
    },
    stderr: (text) => {
      err += text;
    },
    env: { CLARA_HOME: process.env.CLARA_HOME, PATH: process.env.PATH, ...options.env },
    cwd: options.cwd,
    isTTY: false,
    streams: () => ({ stdin: toServer, stdout: fromServer, interactive: false }),
  };
  const exit = run(options.args ?? ['mcp'], io);
  const client = new Client({ name: options.client ?? 'test-harness', version: '1.0.0' });
  await client.connect(new StreamTransport(fromServer, toServer));
  return {
    client,
    stderr: () => err,
    async close() {
      await client.close();
      return exit;
    },
  };
}

/** Serves Clara over HTTP in this process and connects the official client to it. */
export async function httpClient(
  options: ClaraServerOptions & { client?: string },
): Promise<McpConnection> {
  const handler = createMcpHandler(() => createServer(options));
  const transport = new StreamableHTTPClientTransport(new URL('http://clara.test/mcp'), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  const client = new Client(
    { name: options.client ?? 'test-harness', version: '1.0.0' },
    { versionNegotiation: { mode: 'auto' } },
  );
  await client.connect(transport);
  return {
    client,
    stderr: () => '',
    async close() {
      await client.close();
      await handler.close();
      return 0;
    },
  };
}

/** The text of a tool's answer, and whether it was a refusal. */
export async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { type: string; text?: string }[];
  return {
    text: content.map((part) => part.text ?? '').join('\n'),
    isError: result.isError === true,
  };
}

/** The text of a resource. */
export async function readText(client: Client, uri: string): Promise<string> {
  const [first] = (await client.readResource({ uri })).contents;
  if (first === undefined || !('text' in first)) throw new Error(`${uri} has no text`);
  return first.text;
}
