/**
 * `clara serve`: the board in a browser, from this machine only. Loaded only by this command,
 * since it brings the HTTP server with it.
 *
 * The server acts for the person who starts it, so its page may do what only a person may,
 * such as planning a sprint (D2). An agent therefore cannot start one. Nothing it serves can
 * grant trust to a board's commands: that is `clara trust`, at a terminal (D8).
 * It prints a link that carries a fresh key; the page that opens it keeps the key and sends
 * it with every request, and every other request to the board, from another user or program
 * on this machine, is refused (docs/SECURITY-MODEL.md). The browser `--open` starts gets a
 * single-use link instead, since a program's arguments can be listed by other users.
 */
import { spawn } from 'node:child_process';
import { fail } from '../library/errors.js';
import { isAgentActor } from '../library/model/ids.js';
import { findWebBuild, loadAssets, startServer } from '../server/index.js';
import type { Context } from './run.js';

const PORT_LIMIT = 65_535;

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
  const actor = await context.actor();
  if (isAgentActor(actor)) {
    throw fail(
      'PERSON_ONLY',
      `${actor} is an agent, and \`clara serve\` acts for the person who starts it.`,
      'A person starts the board’s server. An agent works through `clara mcp` or the commands.',
    );
  }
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
    onBug: (error) =>
      context.io.stderr(
        `clara serve hit a bug, and carried on: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
      ),
  });
  try {
    if (context.globals.json) {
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
      const browse = context.io.browse ?? openInBrowser;
      await browse(running.openLink()).catch((error: Error) =>
        context.warn(`No browser opened (${error.message}). Open the link above yourself.`),
      );
    }
    await until();
  } finally {
    await running.close();
  }
  return 0;
}
