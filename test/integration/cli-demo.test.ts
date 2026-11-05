/**
 * `clara demo` as a person types it (A6, D-111): the scripted agent run from source, through
 * the real work loop and `clara mcp`. demo.test.ts tests the demo itself; these test what the
 * command adds: the simulation said first, a line per thing that happens, the folder removed
 * or kept, the board served with its simulation note, and Ctrl-C.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { KEY_HEADER } from '../../server/http.js';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

/** The demo's folders left in the temporary folder. */
const left = (tmp: string) => readdirSync(tmp).filter((name) => name.startsWith('clara-demo-'));

describe('clara demo', { timeout: 180_000 }, () => {
  it('works the demo in the terminal, saying first that it is a simulation', async () => {
    const tmp = tempDir('clara-tmp-');
    const person = tempDir('clara-person-');
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, tmp);
    try {
      const s = cliSession();
      const result = await s.clara(['demo', '--headless', '--keep'], {
        env: { CLARA_HOME: person },
      });
      expect(result.code, result.err).toBe(0);
      const lines = result.out.split('\n');
      expect(lines[0]).toMatch(/^This is a simulation: scripted agents, not real ones/);
      for (const line of [
        'Mira Okafor leads Ledger, and 3 agents work 5 tickets of it: atlas, juniper, sage.',
        'LED-4 asks Mira Okafor: When a bill does not divide evenly, who pays the extra cents?',
        'LED-4 Mira Okafor answered: The first people in the list, one cent each.',
        'LED-5 ✗ check test failed (exit 1)',
        'LED-5 attempt 2: the checks failed, so it tries again',
        'LED-6 approved by Mira Okafor',
        '✓ check test passes on the merged work',
      ]) {
        expect(result.out).toContain(line);
      }
      expect(result.out).toMatch(/LED-6 merged into main \([0-9a-f]{7}\)/);
      expect(result.out).toMatch(/Done in \d+ s: 5 tickets merged, 1 question answered\./);
      // Kept: the folder is there, and the command says how to look at it.
      const [kept] = left(tmp);
      expect(kept).toBeDefined();
      expect(result.out).toContain(`clara list`);
      const listed = await s.clara(['list', '--json'], { cwd: `${tmp}/${kept}/ledger` });
      const tickets = JSON.parse(listed.out).tickets as { id: string; status: string }[];
      expect(tickets.find((ticket) => ticket.id === 'LED-6')?.status).toBe('done');
      // The person's own home is never touched: the demo trusts and works in its own.
      expect(readdirSync(person)).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('serves the board, saying it is a simulation, and removes everything on Ctrl-C', async () => {
    const tmp = tempDir('clara-tmp-');
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, tmp);
    try {
      const s = cliSession();
      const browsed: string[] = [];
      let session: unknown;
      let opener = '';
      const result = await s.clara(['demo', '--port', '0'], {
        env: { CLARA_HOME: tempDir('clara-person-') },
        browsed,
        until: async (printed) => {
          // Ctrl-C is listened for from the start; this one is pressed once the board is up.
          await vi.waitFor(() => expect(printed()).toMatch(/#key=/), { timeout: 30_000 });
          const link = new URL(/(http:\/\/\S+#key=\S+)/.exec(printed())?.[1] ?? '');
          await vi.waitFor(() => expect(browsed).toHaveLength(1));
          opener = readFileSync(browsed[0] as string, 'utf8');
          const response = await fetch(new URL('api/session', link), {
            headers: { [KEY_HEADER]: link.hash.slice('#key='.length) },
          });
          session = await response.json();
        },
      });
      expect(result.code, result.err).toBe(0);
      expect(session).toMatchObject({
        ok: true,
        value: { actor: 'mira', simulation: expect.stringMatching(/^This is a simulation/) },
      });
      expect(opener).toContain('#key=');
      expect(result.out).toContain('Stopping the demo…');
      // Stopped: the opener, the server and the demo's folder are gone.
      expect(existsSync(browsed[0] as string)).toBe(false);
      expect(left(tmp)).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    [['demo', '--headless', '--port', '8080'], '--port is for the board in a browser'],
    [['demo'], 'nothing here can stop it'],
  ])('refuses %j before it makes anything', async (args, message) => {
    const tmp = tempDir('clara-tmp-');
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, tmp);
    try {
      const result = await cliSession().clara(args);
      expect(result.code).toBe(2);
      expect(result.err).toContain(message);
      expect(left(tmp)).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
