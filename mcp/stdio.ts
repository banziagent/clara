/**
 * `clara mcp`: the MCP server over stdio, for an agent on this machine. Standard output
 * carries the protocol and nothing else; anything for a person goes to standard error.
 *
 * The board is looked for on every call until it is found, so a server an agent started
 * before `clara init` works once the board exists. One session then serves every call, with
 * one cache that keeps parsed files between them.
 */
import type { Readable, Writable } from 'node:stream';
import { StdioServerTransport, serveStdio } from '@modelcontextprotocol/server/stdio';
import { findBoard, noBoard } from '../cli/where.js';
import { systemEnv, ULID } from '../library/env.js';
import { gitRepoReader } from '../library/git/reader.js';
import type { Session } from '../library/ops/engine.js';
import { createBoardCache } from '../library/ops/load.js';
import { diskLocalStore, diskStorage } from '../library/storage/fs.js';
import { createServer } from './server.js';

export interface StdioOptions {
  /** Where to look for the board. */
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  /** The agent `--as` names, which comes before `CLARA_ACTOR`. */
  actor?: string | undefined;
  stdin: Readable;
  stdout: Writable;
  /** For a person: what went wrong. Never for the agent. */
  warn(text: string): void;
}

/** Serves MCP on stdin and stdout until the client hangs up. */
export async function serveMcp(options: StdioOptions): Promise<void> {
  let session: Session | undefined;
  const board = (): Session => {
    if (session !== undefined) return session;
    const place = findBoard(options.cwd);
    if (!place.exists) throw noBoard(place);
    session = {
      storage: diskStorage(place.dir),
      local: diskLocalStore(place.dir),
      // What a hand-in changed is read from the checkout and kept in the log (D-119).
      repo: gitRepoReader(place.root),
      env: systemEnv(),
      cache: createBoardCache(),
    };
    return session;
  };
  const flag = options.actor === '' ? undefined : options.actor;
  const actor = flag ?? options.env.CLARA_ACTOR;
  if (flag === undefined && actor !== undefined && actor !== '' && !actor.startsWith('agent:')) {
    options.warn(
      `clara mcp: CLARA_ACTOR is "${actor}", a person. Over MCP Clara only acts for agents, so it is not used; set it to agent:<name> to name the agent.`,
    );
  }
  // Set by the conductor for the agent it starts (D-107); anything else is not a run's.
  const run = ULID.test(options.env.CLARA_RUN ?? '') ? options.env.CLARA_RUN : undefined;
  const planRun = ULID.test(options.env.CLARA_PLAN_RUN ?? '')
    ? options.env.CLARA_PLAN_RUN
    : undefined;
  const planPurpose = planRun === undefined ? undefined : options.env.CLARA_PLAN_PURPOSE;
  const ended = new Promise<void>((resolve) => {
    options.stdin.once('end', resolve);
    options.stdin.once('close', resolve);
  });
  const handle = serveStdio(
    () =>
      createServer({
        session: board,
        actor,
        run,
        planRun,
        planPurpose,
        onBug: (error) =>
          options.warn(
            `clara mcp: a bug: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
          ),
      }),
    {
      transport: new StdioServerTransport(options.stdin, options.stdout),
      onerror: (error) => options.warn(`clara mcp: ${error.message}`),
    },
  );
  await ended;
  await handle.close();
}
