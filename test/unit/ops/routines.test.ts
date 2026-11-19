import { describe, expect, it } from 'vitest';
import type { Config } from '../../../library/model/types.js';
import { routineList, routineRun } from '../../../library/ops/routines.js';
import { ticketArchive } from '../../../library/ops/tickets.js';
import { ticketMove } from '../../../library/ops/workflow.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

// The test board's clock starts on Monday 2026-11-16 at 09:00 UTC.
const DAY = 86_400_000;

const ROUTINES: Config['routines'] = [
  {
    name: 'deps-audit',
    every: 'weekly:mon',
    title: 'Audit the dependencies',
    type: 'chore',
    priority: 'p1',
    labels: ['security'],
    body: 'Run `npm audit` and file what it finds.',
    assignee: PERSON,
  },
  { name: 'invoices', every: 'monthly:1', title: 'Send the invoices' },
];

describe('routine.list', () => {
  it('names each occurrence due, its ticket, and the next', async () => {
    const board = testBoard({ routines: ROUTINES });
    const before = await board.run(routineList, AGENT, {});
    expect(before.value).toEqual({
      today: '2026-11-16',
      routines: [
        {
          name: 'deps-audit',
          title: 'Audit the dependencies',
          every: 'weekly:mon',
          occurrence: '2026-11-16',
          next: '2026-11-23',
          ticket: null,
        },
        {
          name: 'invoices',
          title: 'Send the invoices',
          every: 'monthly:1',
          occurrence: '2026-11-01',
          next: '2026-12-01',
          ticket: null,
        },
      ],
    });
    await board.run(routineRun, PERSON, {});
    const after = await board.run(routineList, AGENT, {});
    expect(after.value.routines.map((routine) => routine.ticket)).toEqual(['GEN-1', 'GEN-2']);
  });
});

describe('routine.run', () => {
  it('makes each due ticket once, with what the routine says and its origin', async () => {
    const board = testBoard({ routines: ROUTINES });
    const { value } = await board.run(routineRun, PERSON, {});
    expect(value.created.map((routine) => [routine.name, routine.ticket])).toEqual([
      ['deps-audit', 'GEN-1'],
      ['invoices', 'GEN-2'],
    ]);
    expect(value.existing).toEqual([]);
    expect(await board.ticket('GEN-1')).toMatchObject({
      title: 'Audit the dependencies',
      status: 'todo',
      type: 'chore',
      priority: 'p1',
      labels: ['security'],
      assignee: PERSON,
      origin: 'routine:deps-audit/2026-11-16',
    });
    expect((await board.ticket('GEN-1')).body).toContain('npm audit');
    expect((await board.ticket('GEN-2')).origin).toBe('routine:invoices/2026-11-01');

    const again = await board.run(routineRun, PERSON, {});
    expect(again.value.created).toEqual([]);
    expect(again.value.existing.map((routine) => routine.ticket)).toEqual(['GEN-1', 'GEN-2']);
    expect((await board.board()).tickets.size).toBe(2);
  });

  it('counts an archived ticket as made, and makes the next occurrence when it comes', async () => {
    const board = testBoard({ routines: ROUTINES });
    await board.run(routineRun, PERSON, { name: 'deps-audit' });
    await board.run(ticketMove, PERSON, { id: 'GEN-1', to: 'done' });
    await board.run(ticketArchive, PERSON, { id: 'GEN-1' });
    expect((await board.run(routineRun, PERSON, { name: 'deps-audit' })).value.created).toEqual([]);

    // Three weeks pass with nobody running it: one ticket, for the latest Monday.
    board.env.advance(20 * DAY);
    const { value } = await board.run(routineRun, PERSON, { name: 'deps-audit' });
    expect(value.today).toBe('2026-12-06');
    expect(value.created).toMatchObject([{ occurrence: '2026-11-30', ticket: 'GEN-2' }]);
    expect((await board.ticket('GEN-2')).origin).toBe('routine:deps-audit/2026-11-30');
  });

  it('only says what it would make in a dry run', async () => {
    const board = testBoard({ routines: ROUTINES });
    const { value } = await board.run(routineRun, PERSON, { dry_run: true });
    expect(value.dry_run).toBe(true);
    expect(value.created.map((routine) => [routine.name, routine.ticket])).toEqual([
      ['deps-audit', null],
      ['invoices', null],
    ]);
    expect((await board.board()).tickets.size).toBe(0);
  });

  it('refuses a routine the board does not have, naming the closest', async () => {
    const board = testBoard({ routines: ROUTINES });
    const error = await board.refuse(routineRun, PERSON, { name: 'deps-audt' });
    expect(error.code).toBe('NOT_FOUND');
    expect(error.hint).toContain('Did you mean deps-audit?');
    const empty = await testBoard().refuse(routineRun, PERSON, { name: 'deps-audit' });
    expect(empty.hint).toContain('has no routines');
  });

  it('is run by people, not agents', async () => {
    const board = testBoard({ routines: ROUTINES });
    expect((await board.refuse(routineRun, AGENT, {})).code).toBe('PERSON_ONLY');
  });
});
