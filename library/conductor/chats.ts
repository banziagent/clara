/**
 * Where chats are kept on this machine: `.clara/.local/sessions/<id>.json` (D-158). Several
 * processes write one record (`clara start`, its chat's hooks, the chat's MCP server), so each
 * change is a swap that is tried again when another process came between.
 */
import type { Chat } from '../model/session.js';
import { chatSchema } from '../model/session.js';
import type { LocalStore } from '../storage/types.js';

export const CHATS_PREFIX = 'sessions';

/** How often the process that keeps a chat open says it still runs. */
export const CHAT_BEAT_MS = 60 * 1000;

/** How long after its last beat a chat still counts as open: three missed beats. */
export const CHAT_GONE_MS = 3 * CHAT_BEAT_MS + 15 * 1000;

const chatKey = (id: string) => `${CHATS_PREFIX}/${id}.json`;

export interface ChatList {
  chats: Chat[];
  /** Keys of records that could not be read. */
  unreadable: string[];
}

export interface ChatStore {
  save(chat: Chat): Promise<void>;
  get(id: string): Promise<Chat | undefined>;
  /** Newest first. */
  list(): Promise<ChatList>;
  /**
   * Changes a chat's record. `change` gets the record as it is and returns it changed, or
   * undefined to leave it. Returns the record as written, or undefined when there is none.
   */
  update(id: string, change: (chat: Chat) => Chat | undefined): Promise<Chat | undefined>;
}

function parse(text: string): Chat | undefined {
  try {
    const parsed = chatSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

const serialise = (chat: Chat) => `${JSON.stringify(chatSchema.parse(chat), null, 2)}\n`;

export function chatStore(local: LocalStore): ChatStore {
  return {
    async save(chat) {
      await local.set(chatKey(chat.id), serialise(chat));
    },
    async get(id) {
      const text = await local.get(chatKey(id));
      return text === null ? undefined : parse(text);
    },
    async list() {
      const keys = (await local.keys(CHATS_PREFIX)).filter((key) => key.endsWith('.json'));
      const chats: Chat[] = [];
      const unreadable: string[] = [];
      for (const key of keys) {
        const text = await local.get(key);
        if (text === null) continue;
        const chat = parse(text);
        if (chat === undefined) unreadable.push(key);
        else chats.push(chat);
      }
      // Ids are ULIDs, so the newest sorts last.
      chats.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      return { chats, unreadable };
    },
    async update(id, change) {
      const key = chatKey(id);
      for (let tries = 0; tries < 20; tries++) {
        const text = await local.get(key);
        if (text === null) return undefined;
        const chat = parse(text);
        if (chat === undefined) return undefined;
        const next = change(chat);
        if (next === undefined) return chat;
        if (await local.swap(key, text, serialise(next))) return next;
      }
      return undefined;
    },
  };
}

/**
 * Whether a chat is open now: it has not ended, and its process said it runs a moment ago. A
 * process that died without a word, as on a crash or a closed terminal, stops counting soon.
 */
export function chatIsLive(chat: Chat, now: Date): boolean {
  if (chat.state === 'ended' || chat.ended !== undefined) return false;
  return now.getTime() - Date.parse(chat.beat) < CHAT_GONE_MS;
}
