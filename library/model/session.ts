/**
 * A chat: one conversation with a coding agent that works on the board (D-158, D-169). `clara start` makes
 * one for a ticket, in the ticket's worktree; Clara's MCP server makes one for a chat Clara did
 * not start, such as the one that plans the project. The record lives on the machine the chat
 * runs on, in `.clara/.local/sessions/<id>.json`, and is never committed. The board's log keeps
 * a `chat_started` and a `chat_ended` event for a ticket's chat.
 *
 * The record is local state, not a file format: no JSON Schema is published for it, and `v`
 * lets it change. A record that cannot be read is reported and left alone.
 */
import { z } from 'zod';
import { ULID } from '../env.js';
import {
  actorSchema,
  branchSchema,
  chatAgentSchema,
  chatModelSchema,
  effortSchema,
  ticketIdSchema,
  timestampSchema,
} from './schemas.js';

/**
 * What a chat is doing, as far as Clara knows.
 *
 * - `working`: the chat was given a prompt, or called one of Clara's tools, and has not
 *   finished its turn.
 * - `waiting`: the chat finished its turn, or asks the person something: it waits for them.
 * - `ended`: the chat closed.
 */
export const CHAT_STATES = ['working', 'waiting', 'ended'] as const;
export type ChatState = (typeof CHAT_STATES)[number];

/** `ticket`: started on one ticket. `board`: any other chat that reaches the board. */
export const CHAT_ROLES = ['ticket', 'board'] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];

/** Claude Code's own session id, a UUID, which `--resume` takes. */
export const CLAUDE_SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** Tokens of each kind the API reported, all together (D-176). */
export const tokenCountSchema = z.strictObject({
  input: z.number().int().min(0),
  output: z.number().int().min(0),
  /** Read from the prompt cache, and written to it. */
  cache_read: z.number().int().min(0),
  cache_write: z.number().int().min(0),
});
export type TokenCount = z.output<typeof tokenCountSchema>;

/** A chat's tokens, by the model that used them, as its transcript reports them. */
export const chatTokensSchema = z.record(chatModelSchema, tokenCountSchema);
export type ChatTokens = z.output<typeof chatTokensSchema>;

/** Every token of a count, of all four kinds. */
export function sumTokens(tokens: TokenCount): number {
  return tokens.input + tokens.output + tokens.cache_read + tokens.cache_write;
}

export const chatSchema = z.strictObject({
  v: z.literal(1),
  id: z.string().regex(ULID),
  role: z.enum(CHAT_ROLES),
  /** The ticket a `ticket` chat works on. */
  ticket: ticketIdSchema.optional(),
  /** Who the chat acts as on the board: `agent:claude`, or the name the client gave. */
  actor: actorSchema,
  /** The agent the chat runs, when `clara start` opened it; Claude Code when not given. */
  agent: chatAgentSchema.optional(),
  /** The model it was started on, in the agent's own words. */
  model: chatModelSchema.optional(),
  effort: effortSchema.optional(),
  /** The agent's own session id, which Clara chose: Claude Code's or Copilot's. */
  claude_session: z.string().regex(CLAUDE_SESSION).optional(),
  /** The folder the chat works in. */
  cwd: z.string().min(1).max(4096),
  branch: branchSchema.optional(),
  /** The machine and process that keep the chat open: `clara start`, or the MCP server. */
  host: z.string().min(1).max(255),
  pid: z.number().int().min(1),
  state: z.enum(CHAT_STATES),
  started: timestampSchema,
  /** When the chat last did something Clara saw: a prompt, a tool call, the end of a turn. */
  seen: timestampSchema,
  /**
   * When the process that keeps the chat open last said it runs. It says so every minute, so a
   * chat whose process died without a word stops counting as open a few minutes later.
   */
  beat: timestampSchema,
  ended: timestampSchema.optional(),
  /** The last of Clara's tools the chat called, such as `clara_checkpoint`. */
  last: z.string().min(1).max(80).optional(),
  /** How many of Clara's tools it called. */
  calls: z.number().int().min(0),
  /** How the process that kept it open exited, for a chat `clara start` made. */
  exit_code: z.number().int().optional(),
  /** The tokens it used so far, by model, from Claude Code's transcript at each turn's end. */
  tokens: chatTokensSchema.optional(),
  /** Seconds it spent waiting for the person: from a turn's end to their next prompt. */
  waited_s: z.number().int().min(0).optional(),
});
export type Chat = z.output<typeof chatSchema>;

/** A chat as `session.list` returns it: the record, and whether it is open now. */
export const listedChatSchema = chatSchema.extend({
  /** True while the process that keeps it open is running. */
  live: z.boolean(),
});
export type ListedChat = z.output<typeof listedChatSchema>;
