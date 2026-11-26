/**
 * The command lines `clara start` opens a chat with on an agent other than Claude Code
 * (D-169). Each uses only flags the agent's own documentation gives for an interactive
 * session with a first prompt:
 *
 * - Codex: `codex [PROMPT]`, `-m`, and `-c key=value` for the reasoning effort, the developer
 *   instructions and Clara's MCP server; `--sandbox workspace-write` and
 *   `--ask-for-approval on-request` keep the person asked, and `--add-dir` lets a worktree's
 *   commits reach the repository's shared folders.
 * - Gemini CLI: `gemini -i PROMPT`, `-m`, `--approval-mode default`.
 * - Cursor: `cursor-agent [PROMPT]`, `--model`.
 * - Copilot: `copilot -i PROMPT`, `--model`, `--effort`, `--additional-mcp-config`.
 * - Antigravity: `agy -i PROMPT`, `--model`.
 *
 * None of them lets Clara choose the session's id, so a chat on one of them is not carried on
 * by `clara start`; none has Claude Code's hooks, so Clara does not know when it waits; and
 * only Claude Code's settings enforce the refused git commands. The others are told the same
 * rules. Codex and Copilot reach the board through Clara's MCP server; Gemini CLI, Cursor and
 * Antigravity take no MCP server for one session, so they use the `clara` command, which acts
 * as them through CLARA_ACTOR.
 *
 * Every word here comes from Clara's own paths, checked names and the chat's rules and first
 * prompt, which reach the agent as single arguments, never through a shell.
 */
import type { ChatAgent } from '../library/model/types.js';

/** How a chat agent reaches the board: Clara's MCP server, or the `clara` command. */
export type ChatTools = 'mcp' | 'cli';

/** The program each agent runs as. Cursor keeps `cursor-agent` as a name of its `agent`. */
export const CHAT_PROGRAMS: Record<ChatAgent, string> = {
  claude: 'claude',
  codex: 'codex',
  gemini: 'gemini',
  cursor: 'cursor-agent',
  copilot: 'copilot',
  antigravity: 'agy',
};

/** How each agent reaches the board in a chat. */
export const CHAT_TOOLS: Record<ChatAgent, ChatTools> = {
  claude: 'mcp',
  codex: 'mcp',
  gemini: 'cli',
  cursor: 'cli',
  copilot: 'mcp',
  antigravity: 'cli',
};

/** Clara's MCP server, as the agent starts it, and what it runs with. */
export interface ChatMcp {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface OtherChat {
  agent: Exclude<ChatAgent, 'claude'>;
  model: string | undefined;
  effort: string | undefined;
  /** The chat's rules. */
  rules: string;
  /** The first message. */
  prompt: string;
  /** Clara's MCP server, for an agent that takes one for a session. */
  mcp: ChatMcp;
  /** Folders outside the worktree its commits write to (Codex's sandbox). */
  writable: string[];
}

/** A value for Codex's `-c key=value`, which reads it as TOML: a JSON string or list is one. */
const toml = (value: string | string[]): string => JSON.stringify(value);

/** The rules first, then the ticket, for an agent that takes no instructions of their own. */
function withRules(rules: string, prompt: string): string {
  return `${rules}\n\n---\n\n${prompt}`;
}

/** The arguments an agent other than Claude Code opens a chat with. */
export function otherChatArgs(chat: OtherChat): string[] {
  const { model, effort } = chat;
  switch (chat.agent) {
    case 'codex':
      return [
        ...(model === undefined ? [] : ['-m', model]),
        ...(effort === undefined ? [] : ['-c', `model_reasoning_effort=${toml(effort)}`]),
        '-c',
        `developer_instructions=${toml(chat.rules)}`,
        '-c',
        `mcp_servers.clara.command=${toml(chat.mcp.command)}`,
        '-c',
        `mcp_servers.clara.args=${toml(chat.mcp.args)}`,
        ...Object.entries(chat.mcp.env).flatMap(([key, value]) => [
          '-c',
          `mcp_servers.clara.env.${key}=${toml(value)}`,
        ]),
        '--sandbox',
        'workspace-write',
        '--ask-for-approval',
        'on-request',
        ...chat.writable.flatMap((folder) => ['--add-dir', folder]),
        '--',
        chat.prompt,
      ];
    case 'copilot':
      return [
        ...(model === undefined ? [] : ['--model', model]),
        ...(effort === undefined ? [] : ['--effort', effort]),
        '--additional-mcp-config',
        JSON.stringify({
          mcpServers: {
            clara: {
              type: 'local',
              command: chat.mcp.command,
              args: chat.mcp.args,
              env: chat.mcp.env,
              tools: ['*'],
            },
          },
        }),
        '-i',
        withRules(chat.rules, chat.prompt),
      ];
    case 'gemini':
      return [
        ...(model === undefined ? [] : ['-m', model]),
        '--approval-mode',
        'default',
        '-i',
        withRules(chat.rules, chat.prompt),
      ];
    case 'cursor':
      return [
        ...(model === undefined ? [] : ['--model', model]),
        withRules(chat.rules, chat.prompt),
      ];
    case 'antigravity':
      return [
        ...(model === undefined ? [] : ['--model', model]),
        '-i',
        withRules(chat.rules, chat.prompt),
      ];
  }
}
