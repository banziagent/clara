/**
 * The rules that make the board follow its repository (D12, D-129): which ids a commit or a
 * branch names, which a message closes, who is credited with a merge, and what one sync
 * records, given what earlier syncs recorded.
 */
import { describe, expect, it } from 'vitest';
import type { GitCommit } from '../../../library/model/history.js';
import type { Event, Ticket } from '../../../library/model/types.js';
import {
  CLOCK_SLACK_MS,
  CODE_SHOWN,
  codeOf,
  idsClosed,
  idsInBranch,
  idsInMessage,
  isBoardCommit,
  isRevert,
  LINKS_PER_SYNC,
  mergedBy,
  type SyncChange,
  type SyncFacts,
  syncChanges,
} from '../../../library/rules/sync.js';
import { byId, makeTicket } from '../../helpers/factory.js';
import { fc } from '../../helpers/property.js';

const ADA = { name: 'Ada Lovelace', email: 'ada@example.com' };
const GRACE = { name: 'Grace Hopper', email: 'grace@example.com' };
const WEB_FLOW = { name: 'GitHub', email: 'noreply@github.com' };

let counter = 0;
function sha(): string {
  counter += 1;
  return counter.toString(16).padStart(40, '0');
}

function commit(message: string, extra: Partial<GitCommit> = {}): GitCommit {
  return {
    sha: sha(),
    message,
    author: ADA,
    committer: ADA,
    at: '2026-11-17T10:00:00Z',
    ...extra,
  };
}

const signIn = makeTicket({ id: 'GEN-1', title: 'Sign in with email' });
const reset = makeTicket({ id: 'GEN-2', title: 'Reset a password' });
const epic = makeTicket({ id: 'GEN-3', title: 'Accounts', type: 'epic' });

function facts(extra: Partial<SyncFacts> = {}): SyncFacts {
  return {
    key: 'GEN',
    tickets: byId([signIn, reset, epic]),
    events: [],
    branches: [],
    naming: [],
    onBase: [],
    // Each commit lands as itself unless a test says otherwise.
    landing: (id) => [...(extra.onBase ?? [])].find((entry) => entry.sha === id),
    ...extra,
  };
}

/** The `synced` events `sync.apply` writes for these changes, as a later sync reads them. */
function recorded(changes: readonly SyncChange[]): Event[] {
  return changes.map((change, index) => ({
    v: 1,
    id: `01M7V9TC25H6YPW63S1FJ7CH${String(index).padStart(2, '0')}`,
    ts: '2026-11-18T09:00:00Z',
    actor: 'system',
    kind: 'synced',
    ticket: change.ticket,
    data: {
      commits: change.commits,
      branches: change.branches,
      landed: change.landed,
    },
  }));
}

describe('the code a ticket shows', () => {
  it('gathers every sync of the ticket, newest commit first, each once', () => {
    const older = commit('GEN-1: the form', { at: '2026-11-17T09:00:00Z' });
    const newer = commit('GEN-1: the email', { at: '2026-11-17T11:00:00Z' });
    const first = syncChanges(
      facts({ naming: [older], branches: [{ name: 'gen-1-form', at: older.at }] }),
    );
    const second = syncChanges(
      facts({
        naming: [newer, older],
        branches: [{ name: 'gen-1-email', at: newer.at }],
        events: recorded(first),
      }),
    );
    const code = codeOf([...recorded(first), ...recorded(second), ...recorded(first)], 'GEN-1');
    expect(code.commits.map((entry) => entry.subject)).toEqual([
      'GEN-1: the email',
      'GEN-1: the form',
    ]);
    expect(code.commit_count).toBe(2);
    expect(code.branches).toEqual(['gen-1-email', 'gen-1-form']);
    expect(codeOf(recorded(first), 'GEN-2')).toEqual({
      commits: [],
      commit_count: 0,
      branches: [],
    });
  });

  it('shows the newest commits and counts the rest', () => {
    const many = Array.from({ length: CODE_SHOWN + 5 }, (_, n) =>
      commit(`GEN-1: step ${n}`, { at: new Date(Date.UTC(2026, 10, 17, 10, n)).toISOString() }),
    );
    const code = codeOf(recorded(syncChanges(facts({ naming: many }))), 'GEN-1');
    expect(code.commits).toHaveLength(CODE_SHOWN);
    expect(code.commit_count).toBe(CODE_SHOWN + 5);
    expect(code.commits[0]?.subject).toBe(`GEN-1: step ${CODE_SHOWN + 4}`);
  });

  it('reads a hand-edited event without trusting its shape', () => {
    const odd: Event = {
      v: 1,
      id: '01M7V9TC25H6YPW63S1FJ7CH99',
      ts: '2026-11-18T09:00:00Z',
      actor: 'system',
      kind: 'synced',
      ticket: 'GEN-1',
      data: { commits: [null, 7, { sha: 'abc' }, { sha: 5 }], branches: [3, 'gen-1'] },
    };
    expect(codeOf([odd], 'GEN-1')).toEqual({
      commits: [{ sha: 'abc', subject: '', at: '', author: '' }],
      commit_count: 1,
      branches: ['gen-1'],
    });
  });
});

describe('the ids a commit message names', () => {
  it('reads ids written as the board writes them, once each', () => {
    expect(idsInMessage('GEN-1: the form, then GEN-2 and GEN-1 again', 'GEN')).toEqual([
      'GEN-1',
      'GEN-2',
    ]);
    expect(idsInMessage('wire it up (GEN-12).', 'GEN')).toEqual(['GEN-12']);
    expect(idsInMessage('Merge branch gen-1-sign-in\n\nRefs GEN-2', 'GEN')).toEqual(['GEN-2']);
  });

  it('reads no id inside a longer word, nor one the board could never write', () => {
    // Lowercase is prose, as in utf-8 under a key of UTF.
    expect(idsInMessage('read the file as utf-8', 'UTF')).toEqual([]);
    expect(idsInMessage('XGEN-1, GEN-1a, GEN-1_b, GEN-0, GEN-01', 'GEN')).toEqual([]);
    expect(idsInMessage('PREGEN-4 and GEN-4', 'GEN')).toEqual(['GEN-4']);
  });
});

describe('the ids a branch name holds', () => {
  it('reads them in any case, from any part of the name', () => {
    expect(idsInBranch('gen-12-sign-in', 'GEN')).toEqual(['GEN-12']);
    expect(idsInBranch('ada/GEN-3', 'GEN')).toEqual(['GEN-3']);
    expect(idsInBranch('clara/gen-4-and-gen-5', 'GEN')).toEqual(['GEN-4', 'GEN-5']);
  });

  it('does not read a longer number, or a key inside a longer word, as an id', () => {
    expect(idsInBranch('gen-123', 'GEN')).toEqual(['GEN-123']);
    expect(idsInBranch('oxygen-2', 'GEN')).toEqual([]);
    expect(idsInBranch('main', 'GEN')).toEqual([]);
  });
});

describe('the ids a message closes', () => {
  it('closes an id named straight after any form of a closing word', () => {
    for (const word of [
      'close',
      'closes',
      'closed',
      'fix',
      'fixes',
      'fixed',
      'resolve',
      'resolves',
      'resolved',
    ]) {
      expect(idsClosed(`${word} GEN-7`, 'GEN')).toEqual(['GEN-7']);
      expect(idsClosed(`${word.toUpperCase()}: GEN-7`, 'GEN')).toEqual(['GEN-7']);
    }
    expect(
      idsClosed('Merge pull request #4 from ada/x\n\nFixes GEN-1\nCloses GEN-2', 'GEN'),
    ).toEqual(['GEN-1', 'GEN-2']);
  });

  it('closes only the ids a closing word names, as GitHub reads issues', () => {
    expect(idsClosed('fixes GEN-1, GEN-2', 'GEN')).toEqual(['GEN-1']);
    expect(idsClosed('refs GEN-1, see GEN-2', 'GEN')).toEqual([]);
    // Words that end in a closing word are not one.
    expect(idsClosed('prefix GEN-1, disclosed GEN-2, unresolved GEN-3', 'GEN')).toEqual([]);
    expect(idsClosed('fixes the GEN-1 bug', 'GEN')).toEqual([]);
    // Nor is the end of one that starts further back than a closing word reaches.
    expect(idsClosed(`prefix${' '.repeat(21)}GEN-1`, 'GEN')).toEqual([]);
    expect(idsClosed(`fix${' '.repeat(21)}GEN-1`, 'GEN')).toEqual(['GEN-1']);
  });
});

describe('who merged', () => {
  it('is the committer of the commit that landed', () => {
    expect(mergedBy(commit('Merge', { author: ADA, committer: GRACE }))).toBe('grace-hopper');
  });

  it("is the author when GitHub's website made the commit", () => {
    expect(mergedBy(commit('Merge pull request #4', { author: GRACE, committer: WEB_FLOW }))).toBe(
      'grace-hopper',
    );
  });

  it('is a board name, or nothing when git has no usable name', () => {
    expect(mergedBy(commit('x', { committer: { name: 'José Núñez', email: 'j@x' } }))).toBe(
      'jose-nunez',
    );
    expect(mergedBy(commit('x', { committer: { name: '   ', email: 'j@x' } }))).toBeUndefined();
    expect(mergedBy(commit('x', { committer: { name: 'system', email: 'j@x' } }))).toBeUndefined();
  });
});

describe('the board commits its own changes', () => {
  it('knows them by the subject Clara gives them', () => {
    expect(isBoardCommit('clara: sync, GEN-1 done\n\nGEN-1: done, merged by ada')).toBe(true);
    expect(isBoardCommit('clara: GEN-12 moved to in_review (agent:claude)')).toBe(true);
    expect(isBoardCommit('fix: clara: GEN-1')).toBe(false);
  });
});

describe('one sync', () => {
  it('links each commit to the tickets it names, newest first, with what a reader needs', () => {
    const newer = commit('GEN-1: wire the form\n\nAlso touches GEN-2.', {
      at: '2026-11-17T11:00:00Z',
    });
    const older = commit('GEN-1: the form');
    const changes = syncChanges(facts({ naming: [newer, older] }));
    expect(changes).toEqual([
      {
        ticket: 'GEN-1',
        commits: [
          { sha: newer.sha, subject: 'GEN-1: wire the form', at: newer.at, author: 'Ada Lovelace' },
          { sha: older.sha, subject: 'GEN-1: the form', at: older.at, author: 'Ada Lovelace' },
        ],
        branches: [],
        landed: [],
      },
      {
        ticket: 'GEN-2',
        commits: [
          { sha: newer.sha, subject: 'GEN-1: wire the form', at: newer.at, author: 'Ada Lovelace' },
        ],
        branches: [],
        landed: [],
      },
    ]);
  });

  it('leaves out ids the board has no live ticket for, and its own commits', () => {
    const changes = syncChanges(
      facts({ naming: [commit('GEN-99: not here'), commit('clara: GEN-1 moved to done (ada)')] }),
    );
    expect(changes).toEqual([]);
  });

  it('leaves out a commit made before its ticket existed, beyond a slow clock', () => {
    const created = Date.parse(signIn.created);
    const before = new Date(created - CLOCK_SLACK_MS - 1000).toISOString();
    const slow = new Date(created - CLOCK_SLACK_MS + 1000).toISOString();
    const changes = syncChanges(
      facts({
        naming: [
          commit('GEN-1 from the old tracker', { at: before }),
          commit('GEN-1 now', { at: slow }),
        ],
      }),
    );
    expect(changes.map((change) => change.commits.map((linked) => linked.subject))).toEqual([
      ['GEN-1 now'],
    ]);
  });

  it('links a branch whose name holds an id, once, and not one older than the ticket', () => {
    const changes = syncChanges(
      facts({
        branches: [
          { name: 'gen-1-sign-in', at: '2026-11-17T10:00:00Z' },
          { name: 'GEN-2-old', at: '2025-01-01T00:00:00Z' },
          { name: 'main', at: '2026-11-17T10:00:00Z' },
        ],
      }),
    );
    expect(changes).toEqual([
      { ticket: 'GEN-1', commits: [], branches: ['gen-1-sign-in'], landed: [] },
    ]);
  });

  it('links at most LINKS_PER_SYNC commits to a ticket, newest first, and the rest next time', () => {
    const many = Array.from({ length: LINKS_PER_SYNC + 5 }, (_, n) => commit(`GEN-1 step ${n}`));
    const first = syncChanges(facts({ naming: many }));
    expect(first[0]?.commits).toHaveLength(LINKS_PER_SYNC);
    expect(first[0]?.commits[0]?.subject).toBe('GEN-1 step 0');
    const second = syncChanges(facts({ naming: many, events: recorded(first) }));
    expect(second[0]?.commits.map((linked) => linked.subject)).toEqual(
      many.slice(LINKS_PER_SYNC).map((entry) => entry.message),
    );
  });

  it('closes a ticket when its closing commit lands, crediting who merged', () => {
    const work = commit('Fixes GEN-1');
    const merge = commit('Merge pull request #4 from ada/gen-1', {
      author: GRACE,
      committer: WEB_FLOW,
    });
    const changes = syncChanges(facts({ onBase: [work], landing: () => merge }));
    expect(changes).toEqual([
      {
        ticket: 'GEN-1',
        commits: [],
        branches: [],
        landed: [work.sha],
        close: { from: 'todo', commit: work.sha, merge: merge.sha, by: 'grace-hopper' },
      },
    ]);
  });

  it('names no merge when the closing commit was made on the base branch itself', () => {
    const work = commit('fix GEN-2: the link expires');
    const changes = syncChanges(facts({ onBase: [work] }));
    expect(changes[0]?.close).toEqual({ from: 'todo', commit: work.sha, by: 'ada-lovelace' });
  });

  it('closes nothing whose landing git cannot find', () => {
    const changes = syncChanges(
      facts({ onBase: [commit('Fixes GEN-1')], landing: () => undefined }),
    );
    expect(changes).toEqual([]);
  });

  it('credits the oldest closing commit, and records every one of them', () => {
    const first = commit('fixes GEN-1', { at: '2026-11-17T10:00:00Z', committer: GRACE });
    const second = commit('closes GEN-1 for good', { at: '2026-11-17T12:00:00Z' });
    const changes = syncChanges(facts({ onBase: [second, first] }));
    expect(changes[0]?.landed).toEqual([first.sha, second.sha]);
    expect(changes[0]?.close).toEqual({ from: 'todo', commit: first.sha, by: 'grace-hopper' });
  });

  it('records a closing commit on a ticket already done, or an epic, and moves neither', () => {
    const done = makeTicket({ id: 'GEN-1', status: 'done' });
    const closing = [commit('fixes GEN-1'), commit('closes GEN-3')];
    const changes = syncChanges(facts({ tickets: byId([done, reset, epic]), onBase: closing }));
    expect(changes.map((change) => [change.ticket, change.landed.length, change.close])).toEqual([
      ['GEN-1', 1, undefined],
      ['GEN-3', 1, undefined],
    ]);
  });

  it('does not close again a ticket a person reopened after a merge closed it', () => {
    const work = commit('Fixes GEN-1');
    const first = syncChanges(facts({ onBase: [work] }));
    expect(first[0]?.close).toBeDefined();
    // Reopened: back in progress, with the closing commit recorded.
    const reopened = makeTicket({ id: 'GEN-1', status: 'in_progress' });
    const again = syncChanges(
      facts({ tickets: byId([reopened, reset, epic]), onBase: [work], events: recorded(first) }),
    );
    expect(again).toEqual([]);
  });

  it('closes nothing with a revert, which quotes the closing words of what it undoes', () => {
    const work = commit('Login (closes GEN-1)');
    const first = syncChanges(facts({ onBase: [work] }));
    const reopened = makeTicket({ id: 'GEN-1', status: 'in_progress' });
    const reverts = [
      commit(`Revert "Login (closes GEN-1)"\n\nThis reverts commit ${work.sha}.`),
      // GitHub's Revert button, and a person who rewrote the subject but kept git's body.
      commit('Revert "Login (closes GEN-1)"'),
      commit(`Undo the login (fixes GEN-1)\n\nThis reverts commit ${work.sha.slice(0, 7)}.`),
    ];
    for (const revert of reverts) {
      const again = syncChanges(
        facts({
          tickets: byId([reopened, reset, epic]),
          naming: [revert],
          onBase: [revert, work],
          events: recorded(first),
        }),
      );
      expect(again.map((change) => [change.ticket, change.close, change.landed])).toEqual([
        ['GEN-1', undefined, []],
      ]);
      // It is still linked: the ticket shows the work was undone.
      expect(again[0]?.commits.map((each) => each.sha)).toEqual([revert.sha]);
    }
    // A commit that only mentions reverting closes as any other does.
    expect(isRevert('Fixes GEN-1, which a revert broke')).toBe(false);
    expect(isRevert('Reverting the flag (fixes GEN-1)')).toBe(false);
  });

  it('orders what it records by ticket number', () => {
    const tickets = byId([10, 2, 1].map((n) => makeTicket({ id: `GEN-${n}` })));
    const changes = syncChanges(facts({ tickets, naming: [commit('GEN-10, GEN-2 and GEN-1')] }));
    expect(changes.map((change) => change.ticket)).toEqual(['GEN-1', 'GEN-2', 'GEN-10']);
  });
});

describe('sync, run again', () => {
  const ids = fc.integer({ min: 1, max: 6 }).map((n) => `GEN-${n}`);
  const message = fc
    .tuple(
      fc.constantFrom('', 'fixes ', 'closes ', 'refs ', 'clara: '),
      ids,
      fc.constantFrom('', ' and GEN-2', ', fixes GEN-3'),
    )
    .map(([word, id, more]) => `${word}${id}${more}`);
  const history = fc.record({
    naming: fc.array(message, { maxLength: 12 }),
    onBase: fc.array(fc.boolean(), { maxLength: 12 }),
    branches: fc.array(
      ids.map((id) => id.toLowerCase()),
      { maxLength: 4 },
    ),
    statuses: fc.array(fc.constantFrom<Ticket['status']>('todo', 'in_progress', 'done'), {
      minLength: 6,
      maxLength: 6,
    }),
  });

  it('records nothing new when nothing in git changed', () => {
    fc.assert(
      fc.property(history, (drawn) => {
        const naming = drawn.naming.map((text) => commit(text));
        const onBase = naming.filter((_, n) => drawn.onBase[n] === true);
        const tickets = byId(
          drawn.statuses.map((status, n) => makeTicket({ id: `GEN-${n + 1}`, status })),
        );
        const branches = drawn.branches.map((name) => ({ name, at: '2026-11-17T10:00:00Z' }));
        const first = syncChanges(facts({ tickets, naming, onBase, branches }));
        // Every ticket a sync closes was live and not done, and is credited to someone.
        for (const change of first) {
          if (change.close === undefined) continue;
          expect(tickets.get(change.ticket)?.status).not.toBe('done');
          expect(change.landed).toContain(change.close.commit);
        }
        const second = syncChanges(
          facts({ tickets, naming, onBase, branches, events: recorded(first) }),
        );
        expect(second).toEqual([]);
      }),
    );
  });
});
