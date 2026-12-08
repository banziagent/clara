import { describe, expect, it } from 'vitest';
import { epicPullRequestBody } from '../../../library/conductor/land.js';
import {
  epicBranch,
  isEpicBranch,
  landingBranch,
  landingChanges,
  landingEpic,
} from '../../../library/model/landing.js';
import type { ConductorConfig } from '../../../library/model/types.js';
import { idsClosed } from '../../../library/rules/sync.js';

const PER_TICKET: Pick<ConductorConfig, 'base_branch' | 'land_per'> = { base_branch: 'main' };
const PER_EPIC: Pick<ConductorConfig, 'base_branch' | 'land_per'> = {
  base_branch: 'main',
  land_per: 'epic',
};

describe('where a ticket lands (D-179)', () => {
  it('lands every ticket on the base branch by default', () => {
    expect(landingEpic(PER_TICKET, { epic: 'APP-1' })).toBeUndefined();
    expect(landingBranch(PER_TICKET, { epic: 'APP-1' })).toBe('main');
    expect(landingBranch({ ...PER_TICKET, land_per: 'ticket' }, { epic: 'APP-1' })).toBe('main');
  });

  it("lands a ticket of an epic on the epic's branch under land_per epic, and one with none on base", () => {
    expect(landingEpic(PER_EPIC, { epic: 'APP-1' })).toBe('APP-1');
    expect(landingBranch(PER_EPIC, { epic: 'APP-1' })).toBe('clara/epic/APP-1');
    expect(landingBranch(PER_EPIC, {})).toBe('main');
  });

  it("names an epic's branch, and knows one", () => {
    expect(epicBranch('APP-1')).toBe('clara/epic/APP-1');
    expect(isEpicBranch('clara/epic/APP-1')).toBe(true);
    expect(isEpicBranch('clara/APP-1-sign-in')).toBe(false);
    expect(isEpicBranch('main')).toBe(false);
  });

  it("reads a ticket's changes against its epic's branch, and the base branch when that is not here", async () => {
    const asked: string[] = [];
    const repo = {
      async changes(base: string) {
        asked.push(base);
        return base === 'main' ? { base, files: [], diff: '', truncated: false } : undefined;
      },
    };
    const found = await landingChanges(repo as never, PER_EPIC, { epic: 'APP-1' }, 'b', 100);
    expect(asked).toEqual(['clara/epic/APP-1', 'main']);
    expect(found).toMatchObject({ base: 'main' });

    asked.length = 0;
    await landingChanges(repo as never, PER_TICKET, { epic: 'APP-1' }, 'b', 100);
    expect(asked).toEqual(['main']);
  });
});

describe("an epic's pull request body", () => {
  const epic = { id: 'APP-1', title: 'Sign in' };
  const children = [
    { id: 'APP-2', title: 'Send the link' },
    { id: 'APP-3', title: 'Expire the link, closes #4' },
  ];

  it('lists each ticket with its summary, and closes each of them and the epic', () => {
    const body = epicPullRequestBody(
      epic,
      'clara/epic/APP-1',
      children,
      ['Sent.', undefined],
      'ada',
    );
    expect(body).toContain('**Epic:** APP-1 · Sign in');
    expect(body).toContain('Its 2 tickets were each approved and merged into `clara/epic/APP-1`:');
    expect(body).toContain('- **APP-2** · Send the link\n  Sent.');
    expect(body).toContain('Landed per epic; approved by ada, and opened by Clara.');
    expect(idsClosed(body, 'APP').sort()).toEqual(['APP-1', 'APP-2', 'APP-3']);
    // A title closes nothing on GitHub.
    expect(body).not.toContain('closes #4');
  });

  it('cuts a long summary, and keeps it on one line', () => {
    const long = `${'word '.repeat(200)}\n\nmore`;
    const body = epicPullRequestBody(epic, 'b', children.slice(0, 1), [long], 'ada');
    expect(body).toContain('Its one ticket was approved and merged into `b`:');
    const line = body.split('\n').find((l) => l.startsWith('  word')) ?? '';
    expect(line.length).toBeLessThan(620);
    expect(line.endsWith('…')).toBe(true);
  });
});
