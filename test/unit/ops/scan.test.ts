import { describe, expect, it } from 'vitest';
import { boardScan } from '../../../library/ops/scan.js';
import { ticketArchive } from '../../../library/ops/tickets.js';
import { scanOrigins } from '../../../library/scan/todos.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

const COMMENTS = [
  { path: 'src/app.ts', line: 3, marker: 'TODO', text: 'handle the empty case' },
  { path: 'src/db.ts', line: 40, marker: 'FIXME', text: 'leaks a connection on retry' },
] as const;

describe('board.scan', () => {
  it('previews by default, and writes nothing', async () => {
    const board = testBoard();
    const { value } = await board.run(boardScan, PERSON, { comments: COMMENTS });
    expect(value.apply).toBe(false);
    expect(value.existing).toEqual([]);
    expect(value.created.map((c) => [c.title, c.type, c.ticket])).toEqual([
      ['Handle the empty case', 'task', null],
      ['Leaks a connection on retry', 'bug', null],
    ]);
    expect((await board.board()).tickets.size).toBe(0);
    expect(await board.events()).toEqual([]);
  });

  it('makes a ticket for each comment in the backlog, with its origin and a created event', async () => {
    const board = testBoard();
    const { value } = await board.run(boardScan, PERSON, { comments: COMMENTS, apply: true });
    expect(value.created.map((c) => c.ticket)).toEqual(['GEN-1', 'GEN-2']);
    const [appOrigin, dbOrigin] = scanOrigins(COMMENTS);
    const fixme = await board.ticket('GEN-2');
    expect(fixme).toMatchObject({
      title: 'Leaks a connection on retry',
      type: 'bug',
      status: 'backlog',
      origin: dbOrigin,
    });
    expect(fixme.body).toBe(
      'Found by `clara scan`: a FIXME comment at `src/db.ts:40`.\n\n> leaks a connection on retry',
    );
    expect((await board.ticket('GEN-1')).origin).toBe(appOrigin);
    const events = await board.events();
    expect(events.map((e) => [e.kind, e.ticket])).toEqual([
      ['created', 'GEN-1'],
      ['created', 'GEN-2'],
    ]);
  });

  it('never makes a comment its ticket twice, when lines move or the ticket is archived', async () => {
    const board = testBoard();
    await board.run(boardScan, PERSON, { comments: COMMENTS, apply: true });
    await board.run(ticketArchive, PERSON, { id: 'GEN-1' });
    const moved = [
      { ...COMMENTS[0], line: 12 },
      { ...COMMENTS[1], line: 41 },
      { path: 'src/db.ts', line: 50, marker: 'TODO', text: 'close the pool' },
    ];
    const { value } = await board.run(boardScan, PERSON, { comments: moved, apply: true });
    expect(value.existing.map((c) => c.ticket)).toEqual(['GEN-1', 'GEN-2']);
    expect(value.created.map((c) => [c.ticket, c.title])).toEqual([['GEN-3', 'Close the pool']]);
    const again = await board.run(boardScan, PERSON, { comments: moved, apply: true });
    expect(again.value.created).toEqual([]);
    expect((await board.board()).tickets.size).toBe(2);
  });

  it('is for people only, and refuses a path that leads out of the repository', async () => {
    const board = testBoard();
    expect((await board.refuse(boardScan, AGENT, { comments: COMMENTS })).code).toBe('PERSON_ONLY');
    for (const path of ['../secret.ts', '/etc/passwd', 'src/../../x.ts', 'C:/x.ts']) {
      const refused = await board.refuse(boardScan, PERSON, {
        comments: [{ path, line: 1, marker: 'TODO', text: 'x' }],
      });
      expect(refused.code, path).toBe('INVALID_INPUT');
    }
  });

  it('is offered at the command line and in the SDK, never to agents over MCP', () => {
    expect(boardScan.doors).toEqual(['cli', 'sdk']);
    expect(boardScan.callers).toEqual(['person']);
  });
});
