import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import { serializeConfig, serializeView } from '../../../library/format/config.js';
import {
  serializeAgent,
  serializeRelease,
  serializeSprint,
} from '../../../library/format/records.js';
import { parseTicket, serializeTicket } from '../../../library/format/ticket.js';
import { defaultAgent } from '../../../library/model/defaults.js';
import {
  type BoardCache,
  cachedFiles,
  createBoardCache,
  emptyBoard,
  loadBoard,
  loadConfig,
  restoreBoardCache,
} from '../../../library/ops/load.js';
import { memoryStorage } from '../../../library/storage/memory.js';
import type { Storage } from '../../../library/storage/types.js';
import { ticket } from '../../helpers/arbitraries.js';
import { testBoard } from '../../helpers/board.js';
import { makeConfig, makeSprint, makeTicket } from '../../helpers/factory.js';
import { fc } from '../../helpers/property.js';

const CONFIG = serializeConfig(makeConfig());

function ticketFile(id: string, title = 'Add email sign-in'): string {
  return serializeTicket(makeTicket({ id, title }));
}

/** A storage that counts the reads it serves, and can lose a file between list and read. */
function counting(inner: Storage, vanish: ReadonlySet<string> = new Set()) {
  const reads: string[] = [];
  const storage: Storage = {
    kind: inner.kind,
    read: async (path) => {
      reads.push(path);
      return vanish.has(path) ? null : inner.read(path);
    },
    readBytes: (path) => inner.readBytes(path),
    list: (prefix) => inner.list(prefix),
    version: () => inner.version(),
    commit: (changes, message, expected) => inner.commit(changes, message, expected),
  };
  return { storage, reads };
}

async function rejection(promise: Promise<unknown>): Promise<ClaraError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  if (error instanceof ClaraError) return error;
  throw new Error(`expected a ClaraError, got ${String(error)}`);
}

describe('loading a board', () => {
  it('reads every kind of record, keyed by id or name', async () => {
    const storage = memoryStorage({
      'config.json': CONFIG,
      'tickets/GEN-1.md': ticketFile('GEN-1'),
      'tickets/GEN-2.md': ticketFile('GEN-2', 'Send the sign-in code by email'),
      'archive/GEN-3.md': ticketFile('GEN-3', 'Spike: magic links'),
      'sprints/S1.md': serializeSprint(makeSprint()),
      'releases/v0.1.0.md': serializeRelease({
        id: 'v0.1.0',
        status: 'planned',
        created: '2026-11-16T09:00:00Z',
        body: '',
      }),
      'agents/claude.md': serializeAgent(defaultAgent('claude', 'claude-code')),
      'views/bugs.json': serializeView({ name: 'bugs', query: 'type:bug', layout: 'list' }),
    });
    const board = await loadBoard(storage);
    expect(board.version).toBe(await storage.version());
    expect(board.config.key).toBe('GEN');
    expect([...board.tickets.keys()]).toEqual(['GEN-1', 'GEN-2']);
    expect(board.tickets.get('GEN-2')?.title).toBe('Send the sign-in code by email');
    expect([...board.archived.keys()]).toEqual(['GEN-3']);
    expect([...board.sprints.keys()]).toEqual(['S1']);
    expect([...board.releases.keys()]).toEqual(['v0.1.0']);
    expect([...board.agents.keys()]).toEqual(['claude']);
    expect([...board.views.keys()]).toEqual(['bugs']);
    expect(board.problems).toEqual([]);
    const tags = await storage.list('');
    for (const entry of tags) {
      if (entry.path.startsWith('activity/')) continue;
      expect(board.tags.get(entry.path)).toBe(entry.tag);
    }
  });

  it('ignores files in sub-folders and files with another extension', async () => {
    const storage = memoryStorage({
      'config.json': CONFIG,
      'tickets/GEN-1.md': ticketFile('GEN-1'),
      'tickets/notes.txt': 'not a ticket',
      'tickets/drafts/GEN-9.md': ticketFile('GEN-9'),
      'views/README.md': 'Saved views live here.',
    });
    const board = await loadBoard(storage);
    expect([...board.tickets.keys()]).toEqual(['GEN-1']);
    expect(board.views.size).toBe(0);
    expect(board.problems).toEqual([]);
  });

  it('turns a file it cannot read into a problem and loads the rest', async () => {
    const storage = memoryStorage({
      'config.json': CONFIG,
      'tickets/GEN-1.md': ticketFile('GEN-1'),
      'tickets/GEN-2.md': '---\nid: GEN-2\ntitle: [unclosed\n---\n',
      'sprints/S1.md': 'no front matter at all',
    });
    const board = await loadBoard(storage);
    expect([...board.tickets.keys()]).toEqual(['GEN-1']);
    expect(board.sprints.size).toBe(0);
    expect(board.problems.map((problem) => problem.path)).toEqual([
      'sprints/S1.md',
      'tickets/GEN-2.md',
    ]);
    for (const problem of board.problems) {
      expect(problem.message.startsWith(`${problem.path}: `)).toBe(true);
      expect(problem.hint).toBeTruthy();
    }
  });

  it('reports a file whose name does not match the id inside it', async () => {
    const storage = memoryStorage({
      'config.json': CONFIG,
      'tickets/GEN-7.md': ticketFile('GEN-8'),
    });
    const board = await loadBoard(storage);
    expect(board.tickets.size).toBe(0);
    expect(board.problems).toEqual([
      {
        path: 'tickets/GEN-7.md',
        message: 'tickets/GEN-7.md holds GEN-8, but its file name says GEN-7.',
        hint: 'Rename the file to GEN-8.md, or correct the id inside it. `clara doctor` lists every such file.',
      },
    ]);
  });

  it('reports a ticket that belongs to another project', async () => {
    const storage = memoryStorage({
      'config.json': CONFIG,
      'tickets/OPS-4.md': ticketFile('OPS-4'),
      'archive/OPS-5.md': ticketFile('OPS-5'),
    });
    const board = await loadBoard(storage);
    expect(board.problems.map((problem) => [problem.path, problem.message])).toEqual([
      ['archive/OPS-5.md', 'OPS-5 belongs to project OPS, but this board is GEN.'],
      ['tickets/OPS-4.md', 'OPS-4 belongs to project OPS, but this board is GEN.'],
    ]);
    expect(board.problems[1]?.hint).toBe(
      'Move the file to the board of OPS. To keep it here, give it a free GEN number in its file name and in its id.',
    );
  });

  // Regression (M1 review): the ticket stayed on the board, showed in lists, and its number
  // counted, so the next ticket on a GEN board after OPS-900 was GEN-901 for good.
  it('leaves a ticket of another project off the board, so its number does not count', async () => {
    const board = testBoard();
    await board.storage.commit(
      [{ type: 'write', path: 'tickets/OPS-900.md', content: ticketFile('OPS-900') }],
      'copied in',
    );
    const loaded = await board.board();
    expect([...loaded.tickets.keys()]).toEqual([]);
    expect(await board.create('Send sign-in links by email')).toBe('GEN-1');
  });

  it('keeps a ticket that is both live and archived live, and reports it', async () => {
    const storage = memoryStorage({
      'config.json': CONFIG,
      'tickets/GEN-4.md': ticketFile('GEN-4', 'Live copy'),
      'archive/GEN-4.md': ticketFile('GEN-4', 'Archived copy'),
    });
    const board = await loadBoard(storage);
    expect(board.tickets.get('GEN-4')?.title).toBe('Live copy');
    expect(board.archived.has('GEN-4')).toBe(false);
    expect(board.problems).toEqual([
      {
        path: 'archive/GEN-4.md',
        message: 'GEN-4 is both live and archived.',
        hint: 'Delete one of tickets/GEN-4.md and archive/GEN-4.md, then run `clara doctor`.',
      },
    ]);
  });

  it('freezes every record it returns', async () => {
    const storage = memoryStorage({
      'config.json': CONFIG,
      'tickets/GEN-1.md': serializeTicket(makeTicket({ labels: ['auth'] })),
    });
    const board = await loadBoard(storage);
    const ticket = board.tickets.get('GEN-1');
    expect(Object.isFrozen(ticket)).toBe(true);
    expect(Object.isFrozen(ticket?.labels)).toBe(true);
    expect(Object.isFrozen(ticket?.links)).toBe(true);
    expect(Object.isFrozen(board.config)).toBe(true);
  });

  it('skips a file that was removed between the listing and the read', async () => {
    const inner = memoryStorage({
      'config.json': CONFIG,
      'tickets/GEN-1.md': ticketFile('GEN-1'),
      'tickets/GEN-2.md': ticketFile('GEN-2'),
    });
    const { storage } = counting(inner, new Set(['tickets/GEN-2.md']));
    const board = await loadBoard(storage);
    expect([...board.tickets.keys()]).toEqual(['GEN-1']);
    expect(board.tags.has('tickets/GEN-2.md')).toBe(false);
    expect(board.problems).toEqual([]);
  });

  it('reads more files than fit in one batch', async () => {
    const files: Record<string, string> = { 'config.json': CONFIG };
    for (let n = 1; n <= 150; n++) files[`tickets/GEN-${n}.md`] = ticketFile(`GEN-${n}`);
    const board = await loadBoard(memoryStorage(files));
    expect(board.tickets.size).toBe(150);
  });
});

describe('the board cache', () => {
  it('reads and parses only the files whose tag changed', async () => {
    const inner = memoryStorage({
      'config.json': CONFIG,
      'tickets/GEN-1.md': ticketFile('GEN-1'),
      'tickets/GEN-2.md': ticketFile('GEN-2'),
      'tickets/GEN-3.md': 'broken',
    });
    const { storage, reads } = counting(inner);
    const cache = createBoardCache();

    const first = await loadBoard(storage, cache);
    expect(reads.filter((path) => path.startsWith('tickets/'))).toHaveLength(3);
    expect(first.problems).toHaveLength(1);

    await inner.commit(
      [{ type: 'write', path: 'tickets/GEN-2.md', content: ticketFile('GEN-2', 'Retitled') }],
      'retitle',
    );
    reads.length = 0;
    const second = await loadBoard(storage, cache);
    expect(reads.filter((path) => path.startsWith('tickets/'))).toEqual(['tickets/GEN-2.md']);
    expect(second.tickets.get('GEN-1')).toBe(first.tickets.get('GEN-1'));
    expect(second.tickets.get('GEN-2')?.title).toBe('Retitled');
    expect(second.problems).toEqual(first.problems);
    expect(second.tags.get('tickets/GEN-1.md')).toBe(first.tags.get('tickets/GEN-1.md'));
  });

  it('forgets the files that left the board', async () => {
    const storage = memoryStorage({
      'config.json': CONFIG,
      'tickets/GEN-1.md': ticketFile('GEN-1'),
      'tickets/GEN-2.md': ticketFile('GEN-2'),
    });
    const cache = createBoardCache();
    await loadBoard(storage, cache);
    expect([...cache.files.keys()].sort()).toEqual(['tickets/GEN-1.md', 'tickets/GEN-2.md']);
    await storage.commit([{ type: 'delete', path: 'tickets/GEN-2.md' }], 'remove');
    await loadBoard(storage, cache);
    expect([...cache.files.keys()].sort()).toEqual(['tickets/GEN-1.md']);
  });
});

/** The cache as another process gets it back: through JSON text, as the CLI keeps it. */
function throughJson(cache: BoardCache): BoardCache | undefined {
  return restoreBoardCache(JSON.parse(JSON.stringify(cachedFiles(cache))));
}

describe('a board cache kept between processes', () => {
  it('comes back from JSON the same, frozen, and spares reading the board', async () => {
    const inner = memoryStorage({
      'config.json': CONFIG,
      'tickets/GEN-1.md': ticketFile('GEN-1'),
      'tickets/GEN-2.md': ticketFile('GEN-2', 'Send the sign-in code by email'),
      'tickets/GEN-3.md': 'broken',
      'tickets/GEN-9.md': ticketFile('GEN-8'),
      'sprints/S1.md': serializeSprint(makeSprint()),
    });
    const fresh = createBoardCache();
    const first = await loadBoard(inner, fresh);
    const kept = throughJson(fresh);
    if (kept === undefined) throw new Error('the cache did not come back');
    expect(cachedFiles(kept)).toStrictEqual(cachedFiles(fresh));

    const { storage, reads } = counting(inner);
    const second = await loadBoard(storage, kept);
    // Only the config is read again: every load reads and checks it first.
    expect(reads).toEqual(['config.json']);
    expect(second).toStrictEqual(first);
    expect(Object.isFrozen(second.tickets.get('GEN-1'))).toBe(true);
    expect(Object.isFrozen(second.tickets.get('GEN-1')?.labels)).toBe(true);
    expect(Object.isFrozen(second.sprints.get('S1'))).toBe(true);
  });

  it('keeps every ticket exactly through JSON', () => {
    fc.assert(
      fc.property(ticket, (value) => {
        const cache = createBoardCache();
        const parsed = parseTicket(serializeTicket(value));
        cache.files.set('tickets/X.md', { tag: '1', parsed: { ok: true, value: parsed } });
        expect(throughJson(cache)?.files.get('tickets/X.md')?.parsed).toStrictEqual({
          ok: true,
          value: parsed,
        });
      }),
    );
  });

  it('restores nothing from data it did not write', () => {
    const problem = { path: 'tickets/GEN-1.md', message: 'broken', hint: 'Fix it.' };
    const wrong: unknown[] = [
      undefined,
      null,
      'files',
      { files: [] },
      [null],
      [['tickets/GEN-1.md', '1']],
      [['tickets/GEN-1.md', '1', { ok: true, value: {} }, 'extra']],
      [[1, '1', { ok: true, value: {} }]],
      [['tickets/GEN-1.md', 1, { ok: true, value: {} }]],
      [['tickets/GEN-1.md', '1', { ok: true }]],
      [['tickets/GEN-1.md', '1', { ok: true, value: [] }]],
      [['tickets/GEN-1.md', '1', { ok: true, value: 'text' }]],
      [['tickets/GEN-1.md', '1', { ok: 'yes', value: {} }]],
      [['tickets/GEN-1.md', '1', { ok: false }]],
      [['tickets/GEN-1.md', '1', { ok: false, problem: { path: 'x' } }]],
      [['tickets/GEN-1.md', '1', { ok: false, problem: { ...problem, hint: 3 } }]],
      [['tickets/GEN-1.md', '1', { ok: false, problem: { ...problem, hint: undefined } }]],
      [['tickets/GEN-1.md', '1', []]],
    ];
    for (const files of wrong)
      expect(restoreBoardCache(files), JSON.stringify(files)).toBeUndefined();
    expect(restoreBoardCache([])?.files.size).toBe(0);
    expect(
      restoreBoardCache([['tickets/GEN-1.md', '1', { ok: false, problem }]])?.files.get(
        'tickets/GEN-1.md',
      ),
    ).toEqual({ tag: '1', parsed: { ok: false, problem } });
  });
});

describe('the config', () => {
  it('is required: without it there is no board', async () => {
    const error = await rejection(
      loadBoard(memoryStorage({ 'tickets/GEN-1.md': ticketFile('GEN-1') })),
    );
    expect(error.code).toBe('NO_BOARD');
    expect(error.hint).toContain('clara init');
  });

  it('names the file when it cannot be read', async () => {
    const error = await rejection(
      loadConfig(memoryStorage({ 'config.json': '{"version": 1, "key": 7}' })),
    );
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message.startsWith('.clara/config.json: ')).toBe(true);
    expect(error.hint).toBeTruthy();
  });

  it('passes on any other refusal unchanged', async () => {
    const error = await rejection(loadConfig(memoryStorage({ 'config.json': '{"version": 9}' })));
    expect(error.code).toBe('UNSUPPORTED_VERSION');
    expect(error.message.startsWith('.clara/')).toBe(false);
  });

  it('comes back with its storage tag', async () => {
    const storage = memoryStorage({ 'config.json': CONFIG });
    const { config, tag } = await loadConfig(storage);
    expect(config.name).toBe('Genesis');
    expect(tag).toBe((await storage.read('config.json'))?.tag);
  });
});

describe('an empty board', () => {
  it('has the config and nothing else', () => {
    const config = makeConfig();
    expect(emptyBoard('v0', config)).toEqual({
      version: 'v0',
      config,
      tickets: new Map(),
      archived: new Map(),
      sprints: new Map(),
      releases: new Map(),
      agents: new Map(),
      views: new Map(),
      problems: [],
      tags: new Map(),
    });
  });
});
