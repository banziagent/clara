/**
 * The fake agent (test/fixtures/fake-agent.mjs) behind the real Claude Code adapter, and Clara's
 * MCP server run from source, so conductor tests start real processes with nothing installed.
 */
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AgentAdapter, McpServerSpec } from '../../library/conductor/adapter.js';
import { claudeAdapter } from '../../library/conductor/adapters/claude.js';
import { probeWithin } from '../../library/conductor/probe.js';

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
  'sneak',
  'redirect',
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
  // A minute for `--version`, not Clara's ten seconds: while the whole suite runs under
  // coverage, starting node has taken longer than ten, and the loop then counted the fake
  // agent as not installed and started nothing.
  return claudeAdapter({
    command: process.execPath,
    args: [FAKE_AGENT],
    probe: probeWithin(60_000),
  });
}

/** The stand-in for GitHub's `gh` (test/fixtures/fake-gh.mjs); FAKE_GH_MODE says how it goes. */
export const FAKE_GH = join(root, 'test', 'fixtures', 'fake-gh.mjs');

/** `gh` as landing starts it, but the fake one. */
export function fakeGh(): { command: string; args: string[] } {
  return { command: process.execPath, args: [FAKE_GH] };
}

/** `clara` from source, so what it starts needs no build. */
export function claraFromSource(): { command: string; args: string[] } {
  const loader = pathToFileURL(join(root, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
  return { command: process.execPath, args: ['--import', loader, join(root, 'cli', 'main.ts')] };
}

/** Demo 1's scripted agent from source, as the `demo` adapter starts it once built. */
export function demoAgentFromSource(): { command: string; args: string[] } {
  const loader = pathToFileURL(join(root, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
  return {
    command: process.execPath,
    args: ['--import', loader, join(root, 'cli', 'demo-agent.ts')],
  };
}

/** Demo 1's template, as it ships. */
export const DEMO_TEMPLATE = join(root, 'templates', 'demo');

/** The workflow templates `clara github setup` writes from, in the source tree. */
export const WORKFLOW_TEMPLATES = join(root, 'templates', 'workflows');

/** `clara mcp` from source, so the server the agent reaches needs no build. */
export function claraMcpFromSource(env: Record<string, string> = {}): McpServerSpec {
  const clara = claraFromSource();
  return { command: clara.command, args: [...clara.args, 'mcp'], env };
}
