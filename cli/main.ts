#!/usr/bin/env node
/**
 * The `clara` command. This file stays tiny on purpose: `clara --version` must answer
 * without loading the library, so everything else is imported only when it is needed.
 */
import { fileURLToPath } from 'node:url';
import { VERSION } from '../library/version.js';

const argv = process.argv.slice(2);

/** One question on the terminal. Resolves with nothing when input ends, as with Ctrl-D. */
async function ask(question: string): Promise<string | undefined> {
  const { createInterface } = await import('node:readline');
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    let answered = false;
    lines.question(question, (answer) => {
      answered = true;
      lines.close();
      resolve(answer);
    });
    lines.on('close', () => {
      if (!answered) resolve(undefined);
    });
  });
}

/** Has Node keep what it compiles of Clara under CLARA_HOME (D-123). Bun has no such cache. */
async function keepCompiledCode(): Promise<void> {
  const [{ enableCompileCache }, { existsSync }, { compiledCodeFolder }] = await Promise.all([
    import('node:module'),
    import('node:fs'),
    import('../library/node/home.js'),
  ]);
  const folder = compiledCodeFolder(argv, process.env, existsSync);
  if (folder !== undefined && typeof enableCompileCache === 'function') enableCompileCache(folder);
}

if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-v' || argv[0] === '-V')) {
  process.stdout.write(`${VERSION}\n`);
} else {
  await keepCompiledCode();
  const { run } = await import('./run.js');
  process.exitCode = await run(argv, {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    env: process.env,
    cwd: process.cwd(),
    isTTY: Boolean(process.stdout.isTTY),
    columns: process.stdout.columns,
    ask: process.stdin.isTTY && process.stdout.isTTY ? ask : undefined,
    until: () =>
      new Promise((resolve) => {
        const stop = (): void => {
          process.off('SIGINT', stop);
          process.off('SIGTERM', stop);
          resolve();
        };
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
      }),
    // Node's own flags come first, as when this one started (a loader in development); a
    // debugger's are left out, so the agent's server does not wait for one.
    self: () => ({
      command: process.execPath,
      args: [
        ...process.execArgv.filter((arg) => !arg.startsWith('--inspect')),
        process.argv[1] as string,
      ],
    }),
    // The demo's agent sits beside this file, built or not, and its template in the package.
    demo: () => {
      const agent = import.meta.url.endsWith('.ts') ? './demo-agent.ts' : './demo-agent.js';
      return {
        agent: {
          command: process.execPath,
          args: [
            ...process.execArgv.filter((arg) => !arg.startsWith('--inspect')),
            fileURLToPath(new URL(agent, import.meta.url)),
          ],
        },
        template: fileURLToPath(new URL('../templates/demo/', import.meta.url)),
      };
    },
    workflows: () => fileURLToPath(new URL('../templates/workflows/', import.meta.url)),
    streams: () => ({
      stdin: process.stdin,
      stdout: process.stdout,
      interactive: Boolean(process.stdin.isTTY),
    }),
  });
}
