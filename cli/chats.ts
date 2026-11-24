/**
 * `clara chats`: the Claude Code chats on this machine (D-158), the open ones first. A chat's
 * record lives in `.clara/.local/sessions/`, so each checkout sees the chats started from it.
 */
import { fail } from '../library/errors.js';
import type { ListedChat } from '../library/model/session.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { firstLine, plural, table, took, when } from './print.js';
import type { Context } from './run.js';

/** What a chat is doing, in a word, coloured: working, waiting for you, or ended. */
export function chatWord(context: Context, chat: ListedChat): string {
  const p = context.printer.paint;
  if (!chat.live) return p.dim(chat.state === 'ended' ? 'ended' : 'gone');
  return chat.state === 'waiting' ? p.yellow('waiting for you') : p.cyan('working');
}

export async function runChats(context: Context, input: Record<string, unknown>): Promise<number> {
  const now = context.session().env.clock.now();
  const limit = input.limit === undefined ? 20 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1) {
    throw fail(
      'INVALID_INPUT',
      '--limit must be a whole number of 1 or more.',
      'Write --limit 50.',
    );
  }
  const listed = await context.call<{ chats: ListedChat[]; live: number; waiting: number }>(
    findOperation('session.list') as AnyOperation,
    {
      ...(typeof input.ticket === 'string' && { ticket: input.ticket }),
      live: input.live === true,
      limit,
    },
  );
  const { chats, live, waiting } = listed.value;
  if (context.globals.json) {
    context.json({ chats, live, waiting });
    return 0;
  }
  if (context.globals.quiet) return 0;
  const p = context.printer.paint;
  if (chats.length === 0) {
    context.out([
      typeof input.ticket === 'string'
        ? 'No chats on that ticket from this machine.'
        : input.live === true
          ? 'No chat is open on this machine.'
          : 'No chats on this machine yet.',
      p.dim('clara start <id> opens Claude Code on a ticket.'),
    ]);
    return 0;
  }
  const rows = chats.map((chat) => [
    p.bold(chat.ticket ?? 'board'),
    chatWord(context, chat),
    [chat.model, chat.effort].filter((word) => word !== undefined).join(' '),
    took({ started: chat.started, ended: chat.live ? null : (chat.ended ?? chat.beat) }, now),
    chat.last === undefined ? '' : p.dim(firstLine(chat.last, 30)),
    chat.branch ?? '',
    p.dim(when(chat.started)),
  ]);
  context.out([
    ...table(rows, context.printer.columns, 5),
    '',
    `${plural(live, 'chat')} open${waiting > 0 ? `, ${waiting} waiting for you` : ''}.`,
  ]);
  return 0;
}
