/**
 * What the web app needs from Clara, whoever answers: the local server over HTTP today
 * (`http.ts`), and later the library itself in a page that has the board in hand (C4.10).
 * Views never fetch; they go through a client, so they run the same under either.
 */
import type { z } from 'zod';
import type { BoardValue, Patch } from '../../library/model/patch.js';
import type { Event } from '../../library/model/types.js';
import type { ticketGet } from '../../library/ops/tickets.js';

export type { BoardValue, Event, Patch };
export type Card = BoardValue['tickets'][number];
/** One ticket as `ticket.get` gives it: the whole ticket, its text, and what it waits on. */
export type TicketDetail = z.output<typeof ticketGet.output>;
export type Sprint = BoardValue['sprints'][number];
export type Config = BoardValue['config'];

/** What an operation answered, as `POST /api/ops/<name>` gives it (docs/REST.md). */
export interface Answer<T> {
  value: T;
  version: string;
  changed: boolean;
  /** The ids of the events the call recorded, in order. The first names the change for undo. */
  events: string[];
  warnings: string[];
}

/** A refusal, from a rule of the board or from the server, with Clara's hint. */
export class CallError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'CallError';
  }
}

/** The board cannot be read: a file is broken, or the folder is gone. */
export interface BoardProblem {
  code: string;
  message: string;
  hint: string;
}

/**
 * Where the page stands with the board: still connecting, following it live, cut off and
 * trying again, or turned away because the key is not this server's.
 */
export type Connection = 'connecting' | 'live' | 'offline' | 'locked';

export interface Follower {
  board(board: BoardValue): void;
  patch(patch: Patch): void;
  problem(problem: BoardProblem): void;
  connection(state: Connection): void;
}

export interface Following {
  /** Opens the stream again, to start from a whole board. */
  reconnect(): void;
  close(): void;
}

export interface Session {
  actor: string;
  version: string;
  /** Set when the board is `clara demo`'s: what the page says about it on every screen. */
  simulation?: string;
}

export interface ClaraClient {
  session(): Promise<Session>;
  call<T>(name: string, input?: Record<string, unknown>): Promise<Answer<T>>;
  follow(follower: Follower): Following;
}
