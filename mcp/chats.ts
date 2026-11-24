/**
 * What Clara's MCP server knows about the chat it serves (D-158). In a chat `clara start`
 * opened, CLARA_SESSION names its record, and each tool call stamps it: when, which tool, how
 * many. Any other chat that reaches the board, such as the one planning the project, gets a
 * record of its own on its first call, as a board chat, which the server keeps saying is open
 * while it runs and ends when the chat hangs up. A server a run started records nothing: the
 * run has its own record.
 *
 * Nothing here may break a tool call: what cannot be written is told to the person on
 * standard error, never to the agent.
 */
import { hostname } from 'node:os';
import { CHAT_BEAT_MS, chatStore } from '../library/conductor/chats.js';
import { isoSeconds, ULID } from '../library/env.js';
import { sessionBegin, sessionEnd } from '../library/ops/chats.js';
import { execute, type Session } from '../library/ops/engine.js';

export interface ChatTracker {
  /** After each tool call: which tool, for whom. */
  called(tool: string, actor: string, session: Session): Promise<void>;
  /** When the chat hangs up. */
  close(): Promise<void>;
}

export function chatTracker(options: {
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  /** Set when a run started this server. */
  inRun: string | undefined;
  warn(text: string): void;
}): ChatTracker {
  const given = options.env.CLARA_SESSION;
  let chat = given !== undefined && ULID.test(given) ? given : undefined;
  const ours = chat === undefined && options.inRun === undefined;
  let opened: { session: Session; actor: string; beat: ReturnType<typeof setInterval> } | undefined;
  const warn = (error: unknown) =>
    options.warn(
      `clara mcp: warning: the chat's record was not updated: ${error instanceof Error ? error.message : String(error)}`,
    );

  return {
    async called(tool, actor, session) {
      if (session.local === undefined) return;
      try {
        if (chat === undefined && ours && opened === undefined) {
          chat = session.env.ids.event();
          await execute(sessionBegin, session, actor, {
            chat,
            role: 'board',
            cwd: options.cwd,
            host: hostname(),
            pid: process.pid,
          });
          const store = chatStore(session.local);
          const id = chat;
          const beat = setInterval(() => {
            void store
              .update(id, (record) => ({ ...record, beat: isoSeconds(session.env.clock.now()) }))
              .catch(warn);
          }, CHAT_BEAT_MS);
          beat.unref?.();
          opened = { session, actor, beat };
        }
        if (chat === undefined) return;
        const now = isoSeconds(session.env.clock.now());
        await chatStore(session.local).update(chat, (record) =>
          record.state === 'ended'
            ? undefined
            : { ...record, seen: now, last: tool, calls: record.calls + 1, state: 'working' },
        );
      } catch (error) {
        warn(error);
      }
    },
    async close() {
      if (opened === undefined || chat === undefined) return;
      clearInterval(opened.beat);
      try {
        await execute(sessionEnd, opened.session, opened.actor, { chat });
      } catch (error) {
        warn(error);
      }
    },
  };
}
