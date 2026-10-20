/**
 * The board as it changes, for every open page (D7, "nothing reloads"). The server follows
 * the board's storage; when a commit lands, from this page, the CLI, an agent or a `git pull`,
 * it reads the board again and sends each page only what changed: the cards that differ, the
 * ones that left, and the events since the last look.
 *
 * A page receives Server-Sent Events: `board` with the whole board when it connects (and
 * again whenever it reconnects), then `patch` for each change, and `problem` when the board
 * cannot be read. A patch names the version it applies to (`from`); a page holding another
 * version reconnects to start again from a whole board.
 */
import { isClaraError } from '../library/errors.js';
import { type BoardValue, diffBoards, isEmptyPatch } from '../library/model/patch.js';
import type { Event } from '../library/model/types.js';
import { activityList } from '../library/ops/activity.js';
import { boardGet } from '../library/ops/board.js';
import { execute, type Session } from '../library/ops/engine.js';

/** One Server-Sent Event. JSON has no raw line breaks, so the data is one line. */
export function message(name: string, data: unknown): string {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

export interface LiveOptions {
  session: Session;
  /** Whom the board is read as. Reading changes nothing, so this only names the reader. */
  actor: string;
  /** How often an idle connection gets a comment, so nothing between drops it. */
  heartbeatMs?: number;
  /** How often the board's version is looked at when its storage cannot be watched. */
  pollMs?: number;
  /** Told of anything that escaped a read and was not a ClaraError: a bug. */
  onBug?(error: unknown): void;
}

export interface LiveBoard {
  /** A response that follows the board until the page goes away. */
  stream(request: Request): Response;
  /** Reads the board again and tells every page what changed. Commits do this on their own. */
  refresh(): Promise<void>;
  /** How many pages follow the board now. */
  readonly followers: number;
  /** Ends every stream and stops following the board. */
  close(): void;
}

interface Follower {
  send(text: string): void;
  end(): void;
}

const encoder = new TextEncoder();

export function liveBoard(options: LiveOptions): LiveBoard {
  const { session, actor } = options;
  const followers = new Set<Follower>();
  let current: BoardValue | undefined;
  /** Why the board could not be read the last time, until it can be again. */
  let problem: { code: string; message: string; hint: string } | undefined;
  let newest: string | undefined;
  let running: Promise<void> | undefined;
  let again = false;
  let stopWatching: (() => void) | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  const broadcast = (text: string): void => {
    for (const follower of followers) follower.send(text);
  };

  /** Events newer than any seen before, oldest first. None on the first look. */
  async function newEvents(): Promise<Event[]> {
    const { events } = (await execute(activityList, session, actor, { limit: 200 })).value;
    const first = newest === undefined;
    const fresh = events.filter((event) => newest === undefined || event.id > newest);
    if (events[0] !== undefined && (newest === undefined || events[0].id > newest)) {
      newest = events[0].id;
    }
    return first ? [] : fresh.reverse();
  }

  async function look(): Promise<void> {
    try {
      const next = (await execute(boardGet, session, actor, {})).value;
      const events = await newEvents();
      const patch = diffBoards(current, next, events);
      const before = current;
      current = next;
      problem = undefined;
      // A page that connected while the board could not be read gets all of it now.
      if (before === undefined) broadcast(message('board', next));
      else if (!isEmptyPatch(patch)) broadcast(message('patch', patch));
    } catch (error) {
      if (!isClaraError(error)) options.onBug?.(error);
      problem = isClaraError(error)
        ? { code: error.code, message: error.message, hint: error.hint }
        : {
            code: 'INTERNAL',
            message: 'Clara hit a bug reading the board.',
            hint: 'The terminal running `clara serve` shows what went wrong. Please report it.',
          };
      current = undefined;
      broadcast(message('problem', problem));
    }
  }

  /** Reads the board, once at a time; a change during a read is read straight after. */
  function refresh(): Promise<void> {
    if (running !== undefined) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await look();
        } while (again);
      } finally {
        running = undefined;
      }
    })();
    return running;
  }

  function follow(): void {
    if (stopWatching !== undefined) return;
    const watch = session.storage.watch?.bind(session.storage);
    if (watch !== undefined) {
      stopWatching = watch(() => void refresh());
    } else {
      let seen: string | undefined;
      const timer = setInterval(async () => {
        const version = await session.storage.version().catch(() => undefined);
        if (version !== seen) {
          seen = version;
          void refresh();
        }
      }, options.pollMs ?? 1000);
      stopWatching = () => clearInterval(timer);
    }
    heartbeat = setInterval(() => broadcast(': still here\n\n'), options.heartbeatMs ?? 25_000);
    heartbeat.unref?.();
  }

  function unfollow(): void {
    stopWatching?.();
    stopWatching = undefined;
    clearInterval(heartbeat);
    heartbeat = undefined;
  }

  function leave(follower: Follower | undefined): void {
    if (follower === undefined || !followers.delete(follower)) return;
    if (followers.size === 0) unfollow();
  }

  return {
    stream(request) {
      let follower: Follower | undefined;
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          let open = true;
          follower = {
            send(text) {
              if (open) controller.enqueue(encoder.encode(text));
            },
            end() {
              if (!open) return;
              open = false;
              controller.close();
            },
          };
          // The connection is new, so the board may have changed since anyone looked.
          await refresh();
          if (request.signal.aborted) return;
          if (current !== undefined) follower.send(message('board', current));
          else if (problem !== undefined) follower.send(message('problem', problem));
          followers.add(follower);
          follow();
        },
        cancel() {
          leave(follower);
        },
      });
      request.signal.addEventListener('abort', () => {
        follower?.end();
        leave(follower);
      });
      return new Response(body, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    },
    refresh,
    get followers() {
      return followers.size;
    },
    close() {
      for (const follower of followers) follower.end();
      followers.clear();
      unfollow();
    },
  };
}
