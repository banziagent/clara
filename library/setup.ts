/**
 * The coding agents `clara setup` knows, by the name it is given, and what may be said about
 * each: its name and whether its setup was tried against the real CLI. Kept apart from the
 * command, which writes files, so the web app's settings can list the same agents and the same
 * commands without importing the terminal's code.
 */
import { PACKAGE_NAME } from './version.js';

export const SETUP_AGENTS = [
  'claude',
  'codex',
  'cursor',
  'gemini',
  'antigravity',
  'opencode',
  'copilot',
] as const;
export type SetupAgent = (typeof SETUP_AGENTS)[number];

export interface SetupAgentInfo {
  name: string;
  /** Tried against the real CLI. Every other agent's files follow only its documentation. */
  tried: boolean;
}

export const SETUP_AGENT_INFO: Readonly<Record<SetupAgent, SetupAgentInfo>> = {
  // Claude Code 2.1.327 started the server this writes to .mcp.json: docs/EVIDENCE/M3.md.
  claude: { name: 'Claude Code', tried: true },
  codex: { name: 'Codex', tried: false },
  cursor: { name: 'Cursor', tried: false },
  gemini: { name: 'Gemini CLI', tried: false },
  antigravity: { name: 'Antigravity', tried: false },
  opencode: { name: 'OpenCode', tried: false },
  copilot: { name: 'Copilot CLI', tried: false },
};

/** The day each agent's documentation was read for the paths `clara setup` writes. */
export const DOCUMENTATION_READ = '2026-11-16';

/** What a person types in the repository to set an agent up for this board. */
export function setupCommand(agent: SetupAgent): string {
  return `npx ${PACKAGE_NAME} setup ${agent}`;
}
