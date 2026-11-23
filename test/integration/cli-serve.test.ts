/**
 * `clara serve` on a real socket: it prints a link with a key, a page that sends the key
 * reads and changes the board as the person who started it, and Ctrl-C closes the port.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OPENER_TTL_MS, writeOpener } from '../../cli/serve.js';
import { KEY_HEADER } from '../../server/http.js';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

interface Started {
  url: string;
  link: string;
  port: number;
  actor: string;
}

async function board() {
  const s = cliSession();
  await s.ok(['init', '--yes', '--key', 'GEN', '--name', 'Genesis']);
  await s.ok(['add', 'Send sign-in links']);
  return s;
}

describe('clara serve', () => {
  it('serves the board to the browser that opens its link, as the person, until stopped', async () => {
    const s = await board();
    let started: Started | undefined;
    const result = await s.clara(['serve', '--port', '0', '--json'], {
      until: async (printed) => {
        started = JSON.parse(printed()) as Started;
        const key = new URL(started.link).hash.slice('#key='.length);
        const host = new URL(started.url).host;
        const call = (name: string, input: unknown) =>
          fetch(`${started?.url}api/ops/${name}`, {
            method: 'POST',
            body: JSON.stringify(input),
            headers: {
              origin: `http://${host}`,
              'content-type': 'application/json',
              [KEY_HEADER]: key,
            },
          }).then((response) => response.json());
        const read = await call('board.get', {});
        expect(read.value.tickets.map((card: { title: string }) => card.title)).toEqual([
          'Send sign-in links',
        ]);
        const made = await call('ticket.create', { title: 'Expire sign-in links' });
        expect(made.ok).toBe(true);
      },
    });
    expect(result.code, result.err).toBe(0);
    if (started === undefined) throw new Error('clara serve never said where it was.');
    expect(started.url).toBe(`http://127.0.0.1:${started.port}/`);
    expect(started.link).toMatch(new RegExp(`^${started.url}#key=[\\w-]{43}$`));
    expect(started.actor).toMatch(/^[a-z]/);
    // The change made through the page is on disk, made as the person.
    const listed = JSON.parse(await s.ok(['list', '--json']));
    expect(listed.tickets.map((t: { title: string }) => t.title)).toContain('Expire sign-in links');
    const log = JSON.parse(await s.ok(['log', '--json']));
    const made = log.events.filter((event: { kind: string }) => event.kind === 'created');
    expect(made.map((event: { actor: string }) => event.actor)).toEqual([
      started.actor,
      started.actor,
    ]);
    // Stopped: the port is closed.
    await expect(fetch(started.url)).rejects.toThrow();
  });

  it('says where it is and how to stop it, and opens a browser when asked, without the key', async () => {
    const s = await board();
    const browsed: string[] = [];
    let printed = '';
    let opener = '';
    let mode = 0;
    let folderMode = 0;
    const result = await s.clara(['serve', '--port', '0', '--open'], {
      browsed,
      until: async (out) => {
        printed = out();
        // Another user can list the browser's arguments, so they name a file only this user
        // can read, which sends the browser on to the link.
        opener = readFileSync(browsed[0] as string, 'utf8');
        mode = statSync(browsed[0] as string).mode & 0o777;
        folderMode = statSync(dirname(browsed[0] as string)).mode & 0o777;
      },
    });
    expect(result.code, result.err).toBe(0);
    const link = /(http:\/\/127\.0\.0\.1:\d+\/#key=([\w-]+))/.exec(printed);
    expect(link).not.toBeNull();
    expect(printed).toContain('Keep it to yourself');
    expect(printed).toContain('Ctrl-C');
    expect(browsed).toHaveLength(1);
    expect(browsed[0]).not.toContain(link?.[2]);
    expect(isAbsolute(browsed[0] as string)).toBe(true);
    expect(opener).toContain(`<meta http-equiv="refresh" content="0; url=${link?.[1]}">`);
    expect(opener).toContain('<meta name="referrer" content="no-referrer">');
    if (process.platform !== 'win32') {
      expect(mode).toBe(0o600);
      expect(folderMode).toBe(0o700);
    }
    // Gone once the server stops, with the key it held.
    expect(existsSync(dirname(browsed[0] as string))).toBe(false);
  });

  it('keeps the file it opens a browser with for a minute at most', async () => {
    const link = 'http://127.0.0.1:25272/#key=a"<b>&c';
    const dir = tempDir();
    const opener = writeOpener(link, dir);
    const text = readFileSync(opener.path, 'utf8');
    expect(text).toContain('url=http://127.0.0.1:25272/#key=a&#34;&#60;b&#62;&#38;c"');
    expect(text).not.toContain('<b>');
    opener.remove();
    expect(readdirSync(dir)).toEqual([]);
    expect(OPENER_TTL_MS).toBeLessThanOrEqual(60_000);
  });

  it('uses a fresh key each time it starts', async () => {
    const s = await board();
    const links: string[] = [];
    for (let time = 0; time < 2; time += 1) {
      await s.clara(['serve', '--port', '0', '--quiet'], {
        until: async (out) => {
          links.push(out().trim());
        },
      });
    }
    expect(links[0]).not.toBe(links[1]);
  });

  it('refuses an agent that would see the link: the page acts for a person', async () => {
    const s = await board();
    let ran = false;
    const result = await s.clara(['serve', '--port', '0', '--as', 'agent:claude'], {
      until: async () => {
        ran = true;
      },
    });
    expect(result.code).toBe(3);
    expect(result.err).toContain('acts for the person who starts it');
    expect(result.err).toContain('clara serve --open');
    expect(ran).toBe(false);
  });

  // D-156: an agent may put the board in front of the person, but never holds its key.
  it('lets an agent open the board in the person’s browser, acting for the person, never showing it the key', async () => {
    const s = await board();
    // board() made its ticket as the person at this machine.
    const before = JSON.parse(await s.ok(['log', '--json']));
    const person = before.events.find((event: { kind: string }) => event.kind === 'created').actor;
    expect(person).not.toMatch(/^agent:/);
    for (const format of [['--json'], ['--quiet'], []]) {
      const browsed: string[] = [];
      let printed = '';
      let opener = '';
      const result = await s.clara(
        ['serve', '--port', '0', '--open', ...format, '--as', 'agent:claude'],
        {
          browsed,
          until: async (out) => {
            printed = out();
            opener = readFileSync(browsed[0] as string, 'utf8');
          },
        },
      );
      expect(result.code, result.err).toBe(0);
      const link = /url=(http:\/\/127\.0\.0\.1:\d+\/#key=([\w-]+))/.exec(opener);
      expect(link).not.toBeNull();
      // The key reached the browser's file, and nothing the agent reads.
      expect(printed).not.toContain('#key=');
      expect(printed).not.toContain(link?.[2]);
      expect(result.err).not.toContain(link?.[2]);
      expect(printed).toContain(new URL(link?.[1] as string).origin);
      if (format[0] === '--json') {
        const said = JSON.parse(printed);
        expect(said).toEqual({ url: said.url, port: said.port, actor: person, opened: true });
      }
      if (format.length === 0)
        expect(printed).toContain(`for ${person}, the person at this machine`);
    }
    // The page it opened acts as the person, as theirs always does.
    let started: { url: string } | undefined;
    const browsed: string[] = [];
    const result = await s.clara(
      ['serve', '--port', '0', '--open', '--json', '--as', 'agent:claude'],
      {
        browsed,
        until: async (out) => {
          started = JSON.parse(out());
          const opener = readFileSync(browsed[0] as string, 'utf8');
          const key = /#key=([\w-]+)/.exec(opener)?.[1] as string;
          const host = new URL(started?.url as string).host;
          const made = await fetch(`${started?.url}api/ops/ticket.create`, {
            method: 'POST',
            body: JSON.stringify({ title: 'Made from the page' }),
            headers: {
              origin: `http://${host}`,
              'content-type': 'application/json',
              [KEY_HEADER]: key,
            },
          }).then((response) => response.json());
          expect(made.ok).toBe(true);
        },
      },
    );
    expect(result.code, result.err).toBe(0);
    const log = JSON.parse(await s.ok(['log', '--json']));
    const made = log.events.filter((event: { kind: string }) => event.kind === 'created');
    expect(made.at(-1).actor).toBe(person);
  });

  it('closes the board again when no browser opens for an agent, since nobody else has the link', async () => {
    const s = await board();
    let ran = false;
    const result = await s.clara(['serve', '--port', '0', '--open', '--as', 'agent:claude'], {
      browserFails: 'no display',
      until: async () => {
        ran = true;
      },
    });
    expect(result.code).toBe(1);
    expect(result.err).toContain('No browser opened (no display)');
    expect(result.err).toContain('A person opens it with `clara serve`');
    expect(result.out).not.toContain('#key=');
    expect(ran).toBe(false);
  });

  it('refuses a port that is not one, and a folder with no board', async () => {
    const s = await board();
    const until = async () => {};
    const port = await s.clara(['serve', '--port', '70000'], { until });
    expect(port.code).toBe(2);
    expect(port.err).toContain('is not a port');
    const empty = cliSession();
    const none = await empty.clara(['serve', '--port', '0'], { until });
    expect(none.code).not.toBe(0);
    expect(none.err).toContain('clara init');
  });

  it('says it cannot run where nothing can stop it', async () => {
    const s = await board();
    const result = await s.clara(['serve', '--port', '0']);
    expect(result.code).toBe(2);
    expect(result.err).toContain('Ctrl-C');
  });
});
