import { describe, expect, it } from 'vitest';
import { boardImport, importOrigin } from '../../../library/ops/import.js';
import { ticketArchive } from '../../../library/ops/tickets.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

const AT = '2026-11-01T10:00:00Z';

/** A Beads export of the given issues, one JSON line each. */
function beads(...issues: Record<string, unknown>[]): Record<string, string> {
  const lines = issues.map((issue) =>
    JSON.stringify({
      status: 'open',
      priority: 2,
      issue_type: 'task',
      created_at: AT,
      updated_at: AT,
      ...issue,
    }),
  );
  return { 'issues.jsonl': `${lines.join('\n')}\n` };
}

const blocks = (from: string, to: string) => ({
  issue_id: from,
  depends_on_id: to,
  type: 'blocks',
  created_at: AT,
});

describe('board.import', () => {
  it('previews without writing, then makes the tickets with their dependencies', async () => {
    const board = testBoard();
    // bd-1 waits on bd-2, which comes after it in the export.
    const files = beads(
      { id: 'bd-1', title: 'Ship it', dependencies: [blocks('bd-1', 'bd-2')] },
      { id: 'bd-2', title: 'Build it', status: 'closed', closed_at: AT },
    );
    const preview = await board.run(boardImport, PERSON, { source: 'beads', files });
    expect(preview.value.applied).toBe(false);
    expect(preview.value.created.map((item) => item.ticket)).toEqual([null, null]);
    expect((await board.board()).tickets.size).toBe(0);

    const applied = await board.run(boardImport, PERSON, { source: 'beads', files, apply: true });
    expect(applied.value.created.map((item) => item.ticket)).toEqual(['GEN-1', 'GEN-2']);
    const ship = await board.ticket('GEN-1');
    expect(ship.depends_on).toEqual(['GEN-2']);
    expect(ship.origin).toBe('beads:bd-1');
    const built = await board.ticket('GEN-2');
    expect(built.status).toBe('done');
    expect(built.completed).toBeDefined();
    const events = await board.events();
    expect(events.filter((event) => event.kind === 'created')).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({
      kind: 'imported',
      data: { source: 'beads', created: ['GEN-1', 'GEN-2'], existing: 0 },
    });
  });

  it('makes only what is new, counting archived tickets, and links to earlier imports', async () => {
    const board = testBoard();
    await board.run(boardImport, PERSON, {
      source: 'beads',
      files: beads({ id: 'bd-1', title: 'Build it' }, { id: 'bd-2', title: 'Old' }),
      apply: true,
    });
    await board.run(ticketArchive, PERSON, { id: 'GEN-2' });
    const again = await board.run(boardImport, PERSON, {
      source: 'beads',
      files: beads(
        { id: 'bd-1', title: 'Build it' },
        { id: 'bd-2', title: 'Old' },
        { id: 'bd-3', title: 'Ship it', dependencies: [blocks('bd-3', 'bd-1')] },
      ),
      apply: true,
    });
    expect(again.value.existing).toEqual([
      { original_id: 'bd-1', ticket: 'GEN-1' },
      { original_id: 'bd-2', ticket: 'GEN-2' },
    ]);
    expect(again.value.created.map((item) => item.ticket)).toEqual(['GEN-3']);
    expect((await board.ticket('GEN-3')).depends_on).toEqual(['GEN-1']);
  });

  it('leaves out a dependency that makes a loop, and an item the export has twice', async () => {
    const board = testBoard();
    const result = await board.run(boardImport, PERSON, {
      source: 'beads',
      files: beads(
        { id: 'bd-1', title: 'One', dependencies: [blocks('bd-1', 'bd-2')] },
        { id: 'bd-2', title: 'Two', dependencies: [blocks('bd-2', 'bd-1')] },
        { id: 'bd-1', title: 'One again' },
        // Two ids that the origin, which keeps printable characters only, cannot tell apart.
        { id: 'bd-é', title: 'Three' },
        { id: 'bd-è', title: 'Three again' },
      ),
      apply: true,
    });
    expect(result.value.created.map((item) => item.title)).toEqual(['One', 'Two', 'Three']);
    expect(result.value.skipped).toEqual([
      { original_id: 'bd-1', reason: 'Another item has the same id; the first one is kept.' },
    ]);
    expect((await board.ticket('GEN-1')).depends_on).toEqual(['GEN-2']);
    expect((await board.ticket('GEN-2')).depends_on).toEqual([]);
    expect(result.value.warnings).toEqual(
      expect.arrayContaining([
        'bd-è is in the export twice; only the first was taken.',
        'bd-2: waiting on bd-1 makes a loop; left out.',
      ]),
    );
  });

  it('finds a long id again on the next import, and links to it', async () => {
    const board = testBoard();
    const long = `bd-${'x'.repeat(400)}`;
    const first = beads({ id: long, title: 'Long one' });
    await board.run(boardImport, PERSON, { source: 'beads', files: first, apply: true });
    const files = beads(
      { id: long, title: 'Long one' },
      { id: 'bd-2', title: 'Waits', dependencies: [blocks('bd-2', long)] },
    );
    const again = await board.run(boardImport, PERSON, { source: 'beads', files, apply: true });
    expect(again.value.existing).toEqual([{ original_id: long, ticket: 'GEN-1' }]);
    expect(again.value.created.map((item) => item.ticket)).toEqual(['GEN-2']);
    expect((await board.ticket('GEN-2')).depends_on).toEqual(['GEN-1']);
  });

  it('counts work the source had started as started', async () => {
    const board = testBoard();
    const files = beads(
      { id: 'bd-1', title: 'Going', status: 'in_progress' },
      { id: 'bd-2', title: 'Waiting', status: 'open' },
    );
    await board.run(boardImport, PERSON, { source: 'beads', files, apply: true });
    expect((await board.ticket('GEN-1')).started).toBeDefined();
    expect((await board.ticket('GEN-2')).started).toBeUndefined();
  });

  it('is for people only', async () => {
    const board = testBoard();
    const refused = await board.refuse(boardImport, AGENT, {
      source: 'beads',
      files: beads({ id: 'bd-1', title: 'One' }),
    });
    expect(refused.code).toBe('PERSON_ONLY');
  });
});

describe('importOrigin', () => {
  it('keeps printable characters and the schema length', () => {
    expect(importOrigin('trello', 'a b\tc')).toBe('trello:a_b_c');
    // An id too long to keep whole is hashed, not cut: two ids that share their first 300
    // characters stay two items, and the same id gives the same origin on every import.
    const long = importOrigin('jira', 'X'.repeat(400));
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long).toMatch(/^jira:~[0-9a-f]{16}$/);
    expect(importOrigin('jira', 'X'.repeat(400))).toBe(long);
    expect(importOrigin('jira', `${'X'.repeat(399)}Y`)).not.toBe(long);
    expect(importOrigin('jira', 'X'.repeat(295))).toBe(`jira:${'X'.repeat(295)}`);
  });
});
