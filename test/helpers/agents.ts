/**
 * The fake agent (test/fixtures/fake-agent.mjs) behind the real Claude Code adapter, and Clara's
 * MCP server run from source, so conductor tests start real processes with nothing installed.
 */
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AgentAdapter, McpServerSpec } from '../../library/conductor/adapter.js';
import { claudeAdapter } from '../../library/conductor/adapters/claude.js';

const root = resolve(import.meta.dirname, '../..');

/** The fake agent's script. */
export const FAKE_AGENT = join(root, 'test', 'fixtures', 'fake-agent.mjs');

/** Every mode the fake agent has; the script's header says what each does. */
export const FAKE_AGENT_MODES = [
  'succeed',
  'fix',
  'fail',
  'block',
  'permission',
  'hang',
  'stubborn',
  'crash',
  'budget',
  'turns',
  'idle',
] as const;
export type FakeAgentMode = (typeof FAKE_AGENT_MODES)[number];

/** The Claude Code adapter, starting the fake agent where it would start `claude`. */
export function fakeClaude(): AgentAdapter {
  return claudeAdapter({ command: process.execPath, args: [FAKE_AGENT] });
}

/** `clara` from source, so what it starts needs no build. */
export function claraFromSource(): { command: string; args: string[] } {
  const loader = pathToFileURL(join(root, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
  return { command: process.execPath, args: ['--import', loader, join(root, 'cli', 'main.ts')] };
}

/** `clara mcp` from source, so the server the agent reaches needs no build. */
export function claraMcpFromSource(env: Record<string, string> = {}): McpServerSpec {
  const clara = claraFromSource();
  return { command: clara.command, args: [...clara.args, 'mcp'], env };
}
