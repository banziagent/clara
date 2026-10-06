/**
 * `project.migrate` running a real step, end to end (CLA-11). The format is at version 1, so
 * Clara ships no steps; this file pretends Clara writes version 2 and has one step to get
 * there, and checks the whole operation: what it plans, what `--dry-run` reports and leaves
 * alone, the files it writes, the `migrated` event, and a board that is newer than Clara.
 * The planner and the applier are the real ones; only the version and the list of steps are
 * swapped, for this file alone.
 */
import { describe, expect, it, vi } from 'vitest';
import type { BoardFiles, MigrationStep } from '../../../library/format/migrate.js';
import { projectMigrate, projectShow } from '../../../library/ops/project.js';
import { ticketList } from '../../../library/ops/tickets.js';
import { AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';

/** The paths the step was last shown: the board's files, never its log or local state. */
const shown = vi.hoisted((): string[] => []);

const step = vi.hoisted(
  (): MigrationStep => ({
    from: 1,
    description: 'Priorities are written p0 to p3.',
    migrate(files: BoardFiles) {
      shown.splice(0, shown.length, ...files.keys());
      const out = new Map<string, string>();
      for (const [path, text] of files) {
        if (!path.startsWith('tickets/') && !path.startsWith('archive/')) continue;
        const next = text
          .replace(/^priority: urgent$/m, 'priority: p0')
          .replace(/^priority: high$/m, 'priority: p1')
          .replace(/^priority: low$/m, 'priority: p3');
        if (next !== text) out.set(path, next);
      }
      return out;
    },
  }),
);

vi.mock('../../../library/version.js', async (original) => ({
  ...(await original<typeof import('../../../library/version.js')>()),
  FORMAT_VERSION: 2,
}));

vi.mock('../../../library/format/migrate.js', async (original) => {
  const actual = await original<typeof import('../../../library/format/migrate.js')>();
  return {
    ...actual,
    MIGRATIONS: [step],
    planMigration: (from: number, to = 2, steps: readonly MigrationStep[] = [step]) =>
      actual.planMigration(from, to, steps),
  };
});

async function handEdit(board: TestBoard, path: string, change: (text: string) => string) {
  const text = board.storage.snapshot()[path];
  if (text === undefined) throw new Error(`${path} is not in the test board.`);
  await board.storage.commit([{ type: 'write', path, content: change(text) }], 'a hand edit');
}

const setVersion = (version: number) => (text: string) =>
  text.replace(/"version": \d+/, `"version": ${version}`);

/** A board as a version-1 Clara left it: `high` and `low` where version 2 writes p1 and p3. */
async function versionOneBoard(): Promise<TestBoard> {
  const board = testBoard();
  await board.create('Email sign-in links', { priority: 'p1' });
  await board.create('Session timeout', { priority: 'p3' });
  await board.create('Rate limit the sign-in form');
  await handEdit(board, 'tickets/GEN-1.md', (text) =>
    text.replace('priority: p1', 'priority: high'),
  );
  await handEdit(board, 'tickets/GEN-2.md', (text) =>
    text.replace('priority: p3', 'priority: low'),
  );
  await handEdit(board, 'config.json', setVersion(1));
  return board;
}

describe('project.migrate with a real step (CLA-11)', () => {
  it('is what every other command asks for on an older board', async () => {
    const board = await versionOneBoard();
    const refused = await board.refuse(ticketList, PERSON, {});
    expect(refused.code).toBe('MIGRATION_NEEDED');
    expect(refused.message).toBe('The board uses format version 1; this Clara writes version 2.');
    expect(refused.hint).toContain('`clara migrate`');
  });

  it('reports the plan on a dry run and writes nothing', async () => {
    const board = await versionOneBoard();
    const before = board.storage.snapshot();
    const { value, changed, events } = await board.run(projectMigrate, PERSON, { dry_run: true });
    expect(value).toEqual({
      from: 1,
      to: 2,
      steps: ['Priorities are written p0 to p3.'],
      files: ['config.json', 'tickets/GEN-1.md', 'tickets/GEN-2.md'],
    });
    expect(changed).toBe(false);
    expect(events).toEqual([]);
    expect(board.storage.snapshot()).toEqual(before);
  });

  it('applies the step, sets the version, and records what it did', async () => {
    const board = await versionOneBoard();
    const { value, events } = await board.run(projectMigrate, PERSON, {});
    expect(value.files).toEqual(['config.json', 'tickets/GEN-1.md', 'tickets/GEN-2.md']);

    const files = board.storage.snapshot();
    expect(files['config.json']).toContain('"version": 2');
    expect(files['tickets/GEN-1.md']).toContain('priority: p1');
    expect(files['tickets/GEN-2.md']).toContain('priority: p3');
    expect(events).toMatchObject([
      {
        kind: 'migrated',
        actor: PERSON,
        data: {
          from_version: 1,
          to_version: 2,
          steps: ['Priorities are written p0 to p3.'],
          files: ['config.json', 'tickets/GEN-1.md', 'tickets/GEN-2.md'],
        },
      },
    ]);
    expect(events[0]?.ticket).toBeUndefined();

    // The board reads again, with the upgraded values.
    const { value: listed } = await board.run(ticketList, AGENT, {});
    expect(listed.tickets.map((ticket) => [ticket.id, ticket.priority])).toEqual([
      ['GEN-1', 'p1'],
      ['GEN-3', 'p2'],
      ['GEN-2', 'p3'],
    ]);
    expect((await board.run(projectShow, AGENT, {})).value.key).toBe('GEN');
  });

  it('does nothing on a board that is already current', async () => {
    const board = await versionOneBoard();
    await board.run(projectMigrate, PERSON, {});
    const before = board.storage.snapshot();
    const { value, changed } = await board.run(projectMigrate, PERSON, {});
    expect(value).toEqual({ from: 2, to: 2, steps: [], files: [] });
    expect(changed).toBe(false);
    expect(board.storage.snapshot()).toEqual(before);
  });

  it('upgrades a file in the archive too, and leaves the log alone', async () => {
    const board = testBoard();
    await board.create('Old sign-in page', { priority: 'p0' });
    const log = Object.keys(board.storage.snapshot()).find((path) => path.startsWith('activity/'));
    await board.storage.commit(
      [
        {
          type: 'write',
          path: 'archive/GEN-1.md',
          content: board.storage.snapshot()['tickets/GEN-1.md'] as string,
        },
        { type: 'delete', path: 'tickets/GEN-1.md' },
      ],
      'archived by hand',
    );
    await handEdit(board, 'archive/GEN-1.md', (text) =>
      text.replace('priority: p0', 'priority: urgent'),
    );
    await handEdit(board, 'config.json', setVersion(1));
    const logBefore = board.storage.snapshot()[log as string];

    const { value } = await board.run(projectMigrate, PERSON, {});
    expect(value.files).toEqual(['archive/GEN-1.md', 'config.json']);
    // A step reads the board, not its history: the log is append-only and never rewritten.
    expect(shown.sort()).toEqual(['archive/GEN-1.md', 'config.json']);
    expect(board.storage.snapshot()['archive/GEN-1.md']).toContain('priority: p0');
    expect(board.storage.snapshot()[log as string]?.startsWith(logBefore as string)).toBe(true);
  });

  it('stops on a board newer than this Clara, and writes nothing', async () => {
    const board = await versionOneBoard();
    await handEdit(board, 'config.json', setVersion(3));
    const before = board.storage.snapshot();
    const refused = await board.refuse(projectMigrate, PERSON, {});
    expect(refused.code).toBe('UNSUPPORTED_VERSION');
    expect(refused.message).toBe(
      'This board uses format version 3. This Clara reads up to version 2.',
    );
    expect(board.storage.snapshot()).toEqual(before);
  });

  it('is for people, at the command line and in code', async () => {
    const board = await versionOneBoard();
    expect((await board.refuse(projectMigrate, AGENT, {})).code).toBe('PERSON_ONLY');
    expect(board.storage.snapshot()['config.json']).toContain('"version": 1');
  });
});
