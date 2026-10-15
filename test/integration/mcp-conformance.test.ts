/**
 * The MCP conformance suite (E) over both doors: stdio, against `clara mcp` running as its own
 * process, the way an agent starts it; and Streamable HTTP, the way the hosted app serves it.
 */
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { findBoard } from '../../cli/where.js';
import { systemEnv } from '../../library/env.js';
import { createBoardCache } from '../../library/ops/load.js';
import { diskLocalStore, diskStorage } from '../../library/storage/fs.js';
import { createServer } from '../../mcp/server.js';
import { mcpConformance, Recorder } from '../conformance/mcp.js';

const root = resolve(import.meta.dirname, '../..');
/** Clara from source, so the suite runs without a build. */
const loader = pathToFileURL(join(root, 'node_modules/tsx/dist/loader.mjs')).href;

mcpConformance('stdio, as its own process', {
  async connect(dir, name) {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', loader, join(root, 'cli/main.ts'), 'mcp'],
      cwd: dir,
      env: {
        ...getDefaultEnvironment(),
        ...pick(['CLARA_HOME', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'TZ']),
        NO_COLOR: '1',
      },
      stderr: 'pipe',
    });
    let stderr = '';
    transport.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    const recorder = new Recorder(transport);
    const client = new Client({ name, version: '1.0.0' });
    await client.connect(recorder);
    return { client, recorder, stderr: () => stderr, close: () => client.close() };
  },
});

mcpConformance('Streamable HTTP', {
  async connect(dir, name) {
    const board = findBoard(dir).dir;
    const session = {
      storage: diskStorage(board),
      local: diskLocalStore(board),
      env: systemEnv(),
      cache: createBoardCache(),
    };
    const bugs: unknown[] = [];
    const handler = createMcpHandler(() =>
      createServer({ session: () => session, onBug: (error) => bugs.push(error) }),
    );
    const transport = new StreamableHTTPClientTransport(new URL('http://clara.test/mcp'), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    });
    const recorder = new Recorder(transport);
    const client = new Client({ name, version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
    await client.connect(recorder);
    return {
      client,
      recorder,
      stderr: () => bugs.map(String).join('\n'),
      async close() {
        await client.close();
        await handler.close();
      },
    };
  },
});

function pick(names: readonly string[]): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined) picked[name] = value;
  }
  return picked;
}
