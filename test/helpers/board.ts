/**
 * A board in memory for operation tests: a fixed clock and ids, a machine-local store for
 * undo, output checking on, and retries that do not wait.
 */
import { type FixedEnv, fixedEnv } from '../../library/env.js';
import { type ClaraError, isClaraError } from '../../library/errors.js';
import { serializeConfig } from '../../library/format/config.js';
import { loadLog } from '../../library/log/log.js';
import type { Board } from '../../library/model/board.js';
import type { Config, Event, Ticket } from '../../library/model/types.js';
import type { Operation } from '../../library/ops/define.js';
import { execute, type Result, type Session } from '../../library/ops/engine.js';
import { loadBoard } from '../../library/ops/load.js';
import { ticketCreate } from '../../library/ops/tickets.js';
import {
  type MemoryStorage,
  memoryLocalStore,
  memoryStorage,
} from '../../library/storage/memory.js';
import type { LocalStore } from '../../library/storage/types.js';
import { makeConfig } from './factory.js';

export const PERSON = 'sherwin';
export const OTHER_PERSON = 'bharat';
export const AGENT = 'agent:claude';
export const OTHER_AGENT = 'agent:codex';

export interface TestBoard {
  storage: MemoryStorage;
  env: FixedEnv;
  local: LocalStore;
  session: Session;
  sleeps: number[];
  run<I, O>(operation: Operation<I, O>, actor: string, input?: unknown): Promise<Result<O>>;
  refuse<I, O>(operation: Operation<I, O>, actor: string, input?: unknown): Promise<ClaraError>;
  board(): Promise<Board>;
  ticket(id: string): Promise<Ticket>;
  events(): Promise<Event[]>;
  /** Creates a ticket as a person, in todo unless told otherwise, and returns its id. */
  create(title: string, input?: Record<string, unknown>): Promise<string>;
}

export interface TestBoardOptions {
  /** Start from these files instead of a new board made from `config`. */
  files?: Record<string, string>;
  env?: FixedEnv;
}

export function testBoard(config: Partial<Config> = {}, options: TestBoardOptions = {}): TestBoard {
  const storage = memoryStorage(
    options.files ?? { 'config.json': serializeConfig(makeConfig(config)) },
  );
  const env = options.env ?? fixedEnv();
  const local = memoryLocalStore();
  const sleeps: number[] = [];
  const session: Session = {
    storage,
    env,
    local,
    checkOutput: true,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  };
  const run = <I, O>(operation: Operation<I, O>, actor: string, input: unknown = {}) =>
    execute(operation, session, actor, input);
  return {
    storage,
    env,
    local,
    session,
    sleeps,
    run,
    async refuse(operation, actor, input = {}) {
      try {
        await execute(operation, session, actor, input);
      } catch (error) {
        if (isClaraError(error)) return error;
        throw error;
      }
      throw new Error(`${operation.name} as ${actor} was expected to be refused, and succeeded.`);
    },
    board: () => loadBoard(storage),
    async ticket(id) {
      const board = await loadBoard(storage);
      const ticket = board.tickets.get(id) ?? board.archived.get(id);
      if (ticket === undefined) throw new Error(`There is no ticket ${id} in the test board.`);
      return ticket;
    },
    async events() {
      return (await loadLog(storage)).events;
    },
    async create(title, input = {}) {
      const result = await run(ticketCreate, PERSON, { title, ...input });
      return result.value.ticket.id;
    },
  };
}
