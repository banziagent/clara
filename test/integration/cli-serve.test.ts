/**
 * `clara serve` on a real socket: it prints a link with a key, a browser that opens the link
 * reads and changes the board as the person who started it, and Ctrl-C closes the port.
 */
import { describe, expect, it } from 'vitest';
import { keyCookie } from '../../server/app.js';
import { cliSession } from '../helpers/cli.js';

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
        const opened = await fetch(started.link, { redirect: 'manual' });
        expect(opened.status).toBe(303);
        const cookie = (opened.headers.get('set-cookie') ?? '').split(';')[0] as string;
        expect(cookie).toBe(
          `${keyCookie(started.port)}=${new URL(started.link).pathname.slice(3)}`,
        );
        const host = new URL(started.url).host;
        const call = (name: string, input: unknown) =>
          fetch(`${started?.url}api/ops/${name}`, {
            method: 'POST',
            body: JSON.stringify(input),
            headers: { origin: `http://${host}`, 'content-type': 'application/json', cookie },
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
    expect(started.link).toMatch(new RegExp(`^${started.url}k/[\\w-]{43}$`));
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

  it('says where it is and how to stop it, and opens a browser when asked', async () => {
    const s = await board();
    const browsed: string[] = [];
    let printed = '';
    const result = await s.clara(['serve', '--port', '0', '--open'], {
      browsed,
      until: async (out) => {
        printed = out();
      },
    });
    expect(result.code, result.err).toBe(0);
    const link = /(http:\/\/127\.0\.0\.1:\d+\/k\/[\w-]+)/.exec(printed)?.[1];
    expect(link).toBeDefined();
    expect(printed).toContain('Keep it to yourself');
    expect(printed).toContain('Ctrl-C');
    expect(browsed).toEqual([link]);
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

  it('refuses an agent: the page acts for a person', async () => {
    const s = await board();
    let ran = false;
    const result = await s.clara(['serve', '--port', '0', '--as', 'agent:claude'], {
      until: async () => {
        ran = true;
      },
    });
    expect(result.code).toBe(3);
    expect(result.err).toContain('acts for the person who starts it');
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
