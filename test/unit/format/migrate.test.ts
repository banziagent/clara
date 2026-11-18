import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import {
  applyMigration,
  type BoardFiles,
  MIGRATIONS,
  type MigrationStep,
  planMigration,
} from '../../../library/format/migrate.js';
import { FORMAT_VERSION } from '../../../library/version.js';

function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error('expected a ClaraError');
}

/** Version 1 named its priorities `high` and `low`; version 2 writes `p1` and `p3`. */
const renamePriorities: MigrationStep = {
  from: 1,
  description: 'Priorities are written p0 to p3.',
  migrate(files: BoardFiles) {
    const out = new Map<string, string>();
    for (const [path, text] of files) {
      if (!path.startsWith('tickets/')) continue;
      const next = text
        .replace('priority: high', 'priority: p1')
        .replace('priority: low', 'priority: p3');
      if (next !== text) out.set(path, next);
    }
    return out;
  },
};

/** Version 2 kept saved views in `filters/`; version 3 moves them to `views/`. */
const moveViews: MigrationStep = {
  from: 2,
  description: 'Saved views live in views/.',
  migrate(files: BoardFiles) {
    const out = new Map<string, string | null>();
    for (const [path, text] of files) {
      if (!path.startsWith('filters/')) continue;
      out.set(path, null);
      out.set(`views/${path.slice('filters/'.length)}`, text);
    }
    return out;
  },
};

describe('planning a migration', () => {
  it('has nothing to do while the format is at its first version', () => {
    expect(FORMAT_VERSION).toBe(1);
    expect(MIGRATIONS).toEqual([]);
    expect(planMigration(1)).toEqual([]);
  });

  it('lists the steps from the board version to the current one, oldest first', () => {
    expect(planMigration(1, 3, [moveViews, renamePriorities])).toEqual([
      renamePriorities,
      moveViews,
    ]);
    expect(planMigration(2, 3, [moveViews, renamePriorities])).toEqual([moveViews]);
    expect(planMigration(3, 3, [moveViews, renamePriorities])).toEqual([]);
  });

  it('refuses a board written by a newer Clara and says how to upgrade', () => {
    const error = caught(() => planMigration(4, 3, [renamePriorities, moveViews]));
    expect(error.code).toBe('UNSUPPORTED_VERSION');
    expect(error.message).toBe(
      'The board uses format version 4, and this Clara reads up to version 3.',
    );
    expect(error.hint).toContain('npx clara-ipm@latest');
    expect(error.details).toEqual({ board: 4, supported: 3 });
  });

  it('treats a missing step as a bug in Clara, not in the board', () => {
    const error = caught(() => planMigration(1, 3, [renamePriorities]));
    expect(error.code).toBe('INTERNAL');
    expect(error.message).toBe('Clara has no migration from format version 2 to 3.');
    expect(error.details).toEqual({ from: 2 });
  });

  it.each([0, -1, 1.5, Number.NaN])('refuses %s as a format version', (version) => {
    const error = caught(() => planMigration(version, 3, [renamePriorities, moveViews]));
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.hint).toContain('"version"');
  });
});

describe('applying a migration', () => {
  const board: BoardFiles = new Map([
    ['config.json', '{"version": 1}\n'],
    ['tickets/GEN-1.md', '---\nid: GEN-1\npriority: high\n---\n'],
    ['tickets/GEN-2.md', '---\nid: GEN-2\npriority: p2\n---\n'],
    ['filters/bugs.json', '{"name": "bugs", "query": "type:bug"}\n'],
  ]);

  it('returns only the files that end up different', () => {
    expect(applyMigration(board, [renamePriorities])).toEqual(
      new Map([['tickets/GEN-1.md', '---\nid: GEN-1\npriority: p1\n---\n']]),
    );
  });

  it('chains steps, so each sees what the one before it wrote, and marks removed files null', () => {
    const changes = applyMigration(board, [renamePriorities, moveViews]);
    expect([...changes.keys()]).toEqual([
      'filters/bugs.json',
      'tickets/GEN-1.md',
      'views/bugs.json',
    ]);
    expect(changes.get('filters/bugs.json')).toBeNull();
    expect(changes.get('views/bugs.json')).toBe('{"name": "bugs", "query": "type:bug"}\n');
  });

  it('leaves out a file a step wrote back unchanged, and one that came and went', () => {
    const touchEverything: MigrationStep = {
      from: 1,
      description: 'Rewrites every file as it is.',
      migrate: (files) => new Map([...files, ['tmp/scratch.txt', 'x']]),
    };
    const removeScratch: MigrationStep = {
      from: 2,
      description: 'Removes the scratch file again.',
      migrate: () => new Map([['tmp/scratch.txt', null]]),
    };
    expect(applyMigration(board, [touchEverything, removeScratch])).toEqual(new Map());
  });

  it('does not change the files it was given', () => {
    const before = new Map(board);
    applyMigration(board, [renamePriorities, moveViews]);
    expect(board).toEqual(before);
  });
});
