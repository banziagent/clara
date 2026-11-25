/**
 * `clara projects` (D-166): every Clara project on this machine, read as the person asking,
 * and with `--open` the board in the browser at that list, where another project opens from
 * the same process on a port and with a key of its own.
 */
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KEY_HEADER } from '../../server/http.js';
import { type CliOptions, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

interface Listed {
  projects: {
    board: string;
    root: string;
    key: string;
    name: string;
    tickets: Record<string, number>;
    needs_you: number;
  }[];
}

/** Two projects on one machine: one CLARA_HOME, two repositories. */
async function machine() {
  const options: CliOptions = { env: { CLARA_HOME: tempDir('clara-home-') } };
  const shop = cliSession();
  const pay = cliSession();
  await shop.ok(['init', '--yes', '--key', 'SHOP', '--name', 'Shop front'], options);
  await shop.ok(['add', 'Checkout page'], options);
  await shop.ok(['add', 'Gift cards'], options);
  await shop.ok(['move', '1', 'in_progress'], options);
  await pay.ok(['init', '--yes', '--key', 'PAY', '--name', 'Payments'], options);
  await pay.ok(['add', 'Refunds'], options);
  return { options, shop, pay };
}

/** A call to a served board, as its page makes it. */
function caller(link: string) {
  const url = new URL(link);
  const key = url.hash.slice('#key='.length);
  return (path: string, body?: unknown) =>
    fetch(`${url.origin}/api/${path}`, {
      ...(body === undefined
        ? { headers: { [KEY_HEADER]: key } }
        : {
            method: 'POST',
            body: JSON.stringify(body),
            headers: {
              origin: url.origin,
              'content-type': 'application/json',
              [KEY_HEADER]: key,
            },
          }),
    }).then((response) => response.json());
}

describe('clara projects', () => {
  it('lists every project on this machine with its counts, from any of them', async () => {
    const { options, shop, pay } = await machine();
    const listed = JSON.parse(await shop.ok(['projects', '--json'], options)) as Listed;
    const byKey = Object.fromEntries(listed.projects.map((card) => [card.key, card]));
    expect(Object.keys(byKey).sort()).toEqual(['PAY', 'SHOP']);
    expect(byKey.SHOP).toMatchObject({
      name: 'Shop front',
      root: realpathSync.native(shop.dir),
      board: join(realpathSync.native(shop.dir), '.clara'),
      tickets: { todo: 1, in_progress: 1, done: 0 },
      needs_you: 0,
    });
    expect(byKey.PAY?.tickets.todo).toBe(1);

    const text = await pay.ok(['projects'], options);
    expect(text).toContain('SHOP  Shop front');
    expect(text).toContain('1 in progress, 1 to do');
    expect(text).toContain('PAY  Payments');
    expect(text).toContain('clara projects --open');
  });

  it('says so on a machine where no project has been started', async () => {
    const s = cliSession();
    const options: CliOptions = { env: { CLARA_HOME: tempDir('clara-home-') } };
    expect(await s.ok(['projects'], options)).toContain('No Clara project on this machine yet.');
    expect(JSON.parse(await s.ok(['projects', '--json'], options))).toEqual({ projects: [] });
    const open = await s.clara(['projects', '--open'], options);
    expect(open.code).not.toBe(0);
    expect(open.err).toContain('This machine has no Clara project yet.');
  });

  it('opens the list in the browser, and another project from it on its own port', async () => {
    const { options, shop, pay } = await machine();
    const browsed: string[] = [];
    let listed: { key: string; board: string; here: boolean }[] = [];
    let other: { ok: boolean; value?: { name: string } } | undefined;
    let refused: { ok: boolean; error?: { code: string } } | undefined;
    let link = '';
    const result = await pay.clara(['projects', '--open', '--json'], {
      ...options,
      browsed,
      until: async (printed) => {
        link = (JSON.parse(printed()) as { link: string }).link;
        const call = caller(link);
        expect((await call('session')).value).toMatchObject({ projects: true });
        listed = (await call('projects')).value;
        const shopBoard = listed.find((card) => card.key === 'SHOP')?.board as string;
        refused = await call('projects/open', { board: join(shop.dir, 'nowhere', '.clara') });
        const opened = await call('projects/open', { board: shopBoard });
        const again = await call('projects/open', { board: shopBoard });
        // The same project opens once; asked again, the same board answers.
        expect(again.value.link).toBe(opened.value.link);
        expect(new URL(opened.value.link).port).not.toBe(new URL(link).port);
        other = await caller(opened.value.link)('ops/board.get', {});
      },
    });
    expect(result.code, result.err).toBe(0);
    expect(browsed).toHaveLength(1);
    expect(listed.find((card) => card.key === 'PAY')?.here).toBe(true);
    expect(listed.find((card) => card.key === 'SHOP')?.here).toBe(false);
    expect(refused).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(other).toMatchObject({ ok: true, value: { config: { key: 'SHOP' } } });
    // Both stopped with the command.
    await expect(fetch(new URL(link).origin)).rejects.toThrow();
  });

  it('lists the board it serves even when serving is the first command run in it', async () => {
    const s = cliSession();
    await s.ok(['init', '--yes', '--key', 'NEW', '--name', 'New one'], {
      env: { CLARA_HOME: tempDir('clara-home-') },
    });
    let keys: string[] = [];
    const result = await s.clara(['serve', '--port', '0', '--json'], {
      env: { CLARA_HOME: tempDir('clara-home-') },
      until: async (printed) => {
        const call = caller((JSON.parse(printed()) as { link: string }).link);
        keys = ((await call('projects')).value as { key: string }[]).map((card) => card.key);
      },
    });
    expect(result.code, result.err).toBe(0);
    expect(keys).toEqual(['NEW']);
  });

  it('opens the project used last when run outside every project', async () => {
    const { options } = await machine();
    const outside = cliSession();
    let session: { value?: { projects?: boolean } } | undefined;
    const result = await outside.clara(['projects', '--open', '--json'], {
      ...options,
      browsed: [],
      until: async (printed) => {
        session = await caller((JSON.parse(printed()) as { link: string }).link)('session');
      },
    });
    expect(result.code, result.err).toBe(0);
    expect(session?.value?.projects).toBe(true);
  });
});
