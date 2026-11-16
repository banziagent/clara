/**
 * Runs before every test file. No test may touch the real home directory, the network or a
 * real agent (E1), so everything user-level points at a throwaway folder and outbound
 * requests are refused.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
// Seeds fast-check for every file, also one that imports it directly (E1).
import './property.js';

const sandbox = mkdtempSync(join(tmpdir(), 'clara-test-'));
const home = join(sandbox, 'home');
mkdirSync(join(home, '.config'), { recursive: true });
writeFileSync(join(sandbox, 'gitconfig'), '');

// Clara's own machine-level state.
process.env.CLARA_HOME = join(sandbox, 'clara-home');
// Where `os.homedir()` and other tools look, on every system.
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.XDG_CONFIG_HOME = join(home, '.config');
// Git must not read the developer's identity, signing setup or hooks.
process.env.GIT_CONFIG_GLOBAL = join(sandbox, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.GIT_TERMINAL_PROMPT = '0';

process.env.NO_COLOR = '1';
process.env.TZ = 'UTC';
// Nothing a person, an agent's run or a hook set in the environment may reach the tests.
for (const name of [
  'CLARA_ACTOR',
  'CLARA_DIR',
  'CLARA_RUN',
  'CLARA_SYNCING',
  'CLARA_TICKET',
  'CLARA_TOKEN',
  'GITHUB_TOKEN',
  'GH_TOKEN',
]) {
  delete process.env[name];
}

// Requests may only go to this machine. Tests of the GitHub adapter pass their own fetch.
const realFetch = globalThis.fetch;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!LOOPBACK.has(url.hostname)) {
    throw new Error(`A test tried to reach ${url.host}. Tests never touch the network (E1).`);
  }
  return realFetch(input, init);
}) as typeof fetch;

afterAll(() => {
  rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});
