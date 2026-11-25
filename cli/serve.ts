/**
 * `clara serve`: the board in a browser, from this machine only. Loaded only by this command,
 * since it brings the HTTP server with it.
 *
 * The server acts for the person who starts it, so its page may do what only a person may,
 * such as planning a sprint (D2). An agent may start one only to open it in the person's
 * browser, and then it acts for the person at this machine, and the link with the key goes to
 * the browser alone, never to the agent's output (D-156). Nothing it serves can grant trust
 * to a board's commands: that is `clara trust`, at a terminal (D8).
 * It prints a link that carries a fresh key; the page that opens it keeps the key and sends
 * it with every request, and every other request to the board, from another user or program
 * on this machine, is refused (docs/SECURITY-MODEL.md). `--open` hands the system's browser a
 * file only this user can read, which sends it on to the link, since a program's arguments
 * can be listed by other users and the link must not be.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { landingApprover } from '../library/conductor/approve.js';
import { watchPullRequests } from '../library/conductor/pr-watch.js';
import { terminalOpener } from '../library/conductor/terminal.js';
import type { Env } from '../library/env.js';
import { fail } from '../library/errors.js';
import { isAgentActor } from '../library/model/ids.js';
import { claraHome } from '../library/node/home.js';
import { brainPull } from '../library/ops/brain.js';
import { execute } from '../library/ops/engine.js';
import { findWebBuild, loadAssets, startServer } from '../server/index.js';
import type { Context } from './run.js';
import { boardPuller } from './sync.js';
import { boardCheckout } from './where.js';

const PORT_LIMIT = 65_535;

/** How long the file `--open` writes is kept: long enough for a browser to start cold. */
export const OPENER_TTL_MS = 60_000;

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * A page that sends a browser on to `link`, in a folder only this user can open, for handing
 * to the system's browser in place of the link itself. Another user can list the arguments a
 * program was started with, but cannot read this file.
 */
export function writeOpener(
  link: string,
  dir: string = tmpdir(),
): { path: string; remove(): void } {
  const folder = mkdtempSync(join(dir, 'clara-open-'));
  const path = join(folder, 'open.html');
  const href = escapeHtml(link);
  writeFileSync(
    path,
    [
      '<!doctype html>',
      '<meta charset="utf-8">',
      '<meta name="referrer" content="no-referrer">',
      `<meta http-equiv="refresh" content="0; url=${href}">`,
      '<title>Opening the board</title>',
      `<p>Opening the board. If nothing happens, <a href="${href}">open it here</a>.</p>`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  return { path, remove: () => rmSync(folder, { recursive: true, force: true }) };
}

/** Opens a link in the system's browser, without waiting for it or tying it to the terminal. */
export function openInBrowser(url: string): Promise<void> {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args as string[], { stdio: 'ignore', detached: true });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export async function runServe(context: Context, input: Record<string, unknown>): Promise<number> {
  const asker = await context.actor();
  // An agent may put the board in front of the person, never hold the key that acts as them.
  const forAgent = isAgentActor(asker);
  if (forAgent && input.open !== true) {
    throw fail(
      'PERSON_ONLY',
      `${asker} is an agent, and the link \`clara serve\` prints acts for the person who starts it.`,
      'Open the board in the person’s browser with `clara serve --open`: the link goes to the browser alone.',
    );
  }
  const actor = forAgent ? await context.person() : asker;
  const port = input.port as number | undefined;
  if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > PORT_LIMIT)) {
    throw fail(
      'INVALID_INPUT',
      `--port ${port} is not a port.`,
      `Use a number from 1 to ${PORT_LIMIT}, or 0 for any free port.`,
    );
  }
  const until = context.io.until;
  if (until === undefined) {
    throw fail(
      'INVALID_INPUT',
      '`clara serve` runs until it is stopped, and nothing here can stop it.',
      'Run it in a terminal, and press Ctrl-C to stop it.',
    );
  }
  const session = context.session();
  const checkout = boardCheckout(context.place);
  const build = findWebBuild();
  if (build === undefined) {
    context.warn(
      'The web app is not built here, so the page says so; the API works. Build it with `npm run build`.',
    );
  }
  const running = await startServer({
    session,
    actor,
    ...(port === undefined ? {} : { port }),
    ...(build === undefined ? {} : { assets: loadAssets(build) }),
    // Approving in the review room lands the work here, as `clara approve` does (D-115).
    approve: landingApprover({
      root: context.place.root,
      home: claraHome(context.io.env),
      env: context.io.env,
      ...(context.io.gh !== undefined && { gh: context.io.gh() }),
    }),
    // The board's Start button opens the chat in a terminal here, on macOS (D-159).
    ...(context.io.self !== undefined && {
      openChat: terminalOpener({
        root: context.place.root,
        self: context.io.self(),
        ...(context.io.env.CLARA_HOME !== undefined && { home: context.io.env.CLARA_HOME }),
        ...(context.io.env.TERM_PROGRAM !== undefined && { terminal: context.io.env.TERM_PROGRAM }),
      }),
    }),
    // The brain's Refresh pulls the team's changes, fast-forward only, as `clara sync` does
    // (D-165). A board in no repository has nothing to pull, and the plain operation says so.
    ...(checkout !== undefined && {
      pull: async (caller: { session: typeof session; actor: string }, input: unknown) => {
        const checked = await execute(brainPull, caller.session, caller.actor, input);
        return { ...checked, value: boardPuller(checkout.root, checkout.board)() };
      },
    }),
    ...(await workspaceHomeOf(context, actor, session.env)),
    onBug: (error) =>
      context.io.stderr(
        `clara serve hit a bug, and carried on: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
      ),
  });
  // While it serves, it asks GitHub about the tickets' pull requests, and a merged one approves
  // its ticket (D-162). A machine without gh simply learns nothing.
  const prs = watchPullRequests({
    root: context.place.root,
    session,
    actor,
    env: context.io.env,
    ...(context.io.gh !== undefined && { gh: context.io.gh() }),
    onError: (error) =>
      context.io.stderr(
        `clara serve could not check the pull requests, and carries on: ${error instanceof Error ? error.message : String(error)}\n`,
      ),
  });
  let opener: ReturnType<typeof writeOpener> | undefined;
  try {
    if (forAgent) {
      // The address alone: without the key in the link, it opens nothing.
      if (context.globals.json) {
        context.json({ url: running.url, port: running.port, actor, opened: true });
      } else if (context.globals.quiet) {
        context.out([running.url]);
      } else {
        context.out([
          `Serving the board at ${running.url} for ${actor}, the person at this machine.`,
          'It opens in their browser. The link with the key goes there alone, so it is not shown here.',
          'It runs until this command is stopped.',
        ]);
      }
    } else if (context.globals.json) {
      context.json({ url: running.url, link: running.link, port: running.port, actor });
    } else if (context.globals.quiet) {
      context.out([running.link]);
    } else {
      context.out([
        `Serving the board at ${running.url} as ${actor}.`,
        'Open it with this link, which carries the key to the board. Keep it to yourself:',
        '',
        `  ${running.link}`,
        '',
        'Press Ctrl-C to stop.',
      ]);
    }
    if (input.open === true) {
      opener = writeOpener(running.link);
      const timer = setTimeout(() => opener?.remove(), OPENER_TTL_MS);
      timer.unref();
      const browse = context.io.browse ?? openInBrowser;
      const opened = await browse(opener.path).then(
        () => true,
        (error: Error) => {
          context.warn(
            forAgent
              ? `No browser opened (${error.message}), so the board is closed again. A person opens it with \`clara serve\`.`
              : `No browser opened (${error.message}). Open the link above yourself.`,
          );
          return false;
        },
      );
      // Nobody else has the link, so a server no browser reached serves no one.
      if (forAgent && !opened) return 1;
    }
    await until();
  } finally {
    prs.stop();
    opener?.remove();
    await running.close();
  }
  return 0;
}

/** In workspace mode, the home of every project, read afresh for each request (D13, 2). */
async function workspaceHomeOf(
  context: Context,
  actor: string,
  env: Env,
): Promise<{ home?: { name: string; read(): Promise<unknown> } }> {
  const link = context.place.workspace;
  if (link === undefined) return {};
  const { workspaceHome } = await import('./workspace.js');
  return {
    home: {
      name: link.workspace.name,
      read: () => workspaceHome(link.workspace, actor, env, link.project),
    },
  };
}
