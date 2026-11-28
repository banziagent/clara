import { describe, expect, it } from 'vitest';
import {
  ghReference,
  NAMED_CHECKS,
  namedChecks,
  parsePullRequest,
  summariseChecks,
} from '../../../library/github/pr.js';

const PR = 'https://github.com/acme/app/pull/41';

function answer(fields: Record<string, unknown> = {}): string {
  return JSON.stringify({
    number: 41,
    url: PR,
    state: 'OPEN',
    headRefOid: 'a'.repeat(40),
    mergedAt: null,
    mergedBy: null,
    statusCheckRollup: [],
    ...fields,
  });
}

describe('a pull request reference', () => {
  it('passes a number or an address of a pull request on github.com to gh', () => {
    expect(ghReference('41')).toBe('41');
    expect(ghReference(PR)).toBe(PR);
    expect(ghReference('https://github.com/my-org/app.web_2/pull/1')).toBe(
      'https://github.com/my-org/app.web_2/pull/1',
    );
  });

  it('passes nothing else, so no reference can carry a flag or another host', () => {
    for (const ref of [
      '0',
      '041',
      '-41',
      '--repo=evil/app',
      '41 --web',
      'https://github.com.evil.example/acme/app/pull/41',
      'http://github.com/acme/app/pull/41',
      'https://github.com/acme/app/pull/41/files',
      'https://github.com/acme/app/pull/41#top',
      'https://github.com/acme/app/issues/41',
      'https://github.com/acme/../app/pull/41',
      'https://github.com/acme/../pull/41',
      'https://github.com/acme/./pull/41',
      'https://gitlab.com/acme/app/-/merge_requests/41',
    ]) {
      expect(ghReference(ref), ref).toBeUndefined();
    }
  });
});

describe("a pull request's checks", () => {
  it('says none, passing, pending or failing, failing first', () => {
    expect(summariseChecks([])).toBe('none');
    expect(
      summariseChecks([
        { status: 'COMPLETED', conclusion: 'SUCCESS' },
        { state: 'SUCCESS' },
        { status: 'COMPLETED', conclusion: 'SKIPPED' },
        { status: 'COMPLETED', conclusion: 'NEUTRAL' },
      ]),
    ).toBe('passing');
    expect(
      summariseChecks([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'PENDING' }]),
    ).toBe('pending');
    expect(summariseChecks([{ status: 'QUEUED', conclusion: '' }])).toBe('pending');
    expect(summariseChecks([{ status: 'IN_PROGRESS', conclusion: '' }, { state: 'ERROR' }])).toBe(
      'failing',
    );
    for (const conclusion of ['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED']) {
      expect(summariseChecks([{ status: 'COMPLETED', conclusion }]), conclusion).toBe('failing');
    }
  });

  it('names each check, failed first, then running, then passed', () => {
    expect(
      namedChecks([
        { name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' },
        { context: 'ci/deploy-preview', state: 'PENDING' },
        { name: 'test (node 22)', status: 'COMPLETED', conclusion: 'FAILURE' },
        { name: 'build', status: 'IN_PROGRESS', conclusion: '' },
        { status: 'COMPLETED', conclusion: 'FAILURE' },
      ]),
    ).toEqual([
      { name: 'test (node 22)', result: 'failing' },
      { name: 'build', result: 'pending' },
      { name: 'ci/deploy-preview', result: 'pending' },
      { name: 'lint', result: 'passing' },
    ]);
  });

  it('keeps a name to one line of plain text, and at most so many checks', () => {
    expect(namedChecks([{ name: 'evil\u001b[31m\nname', state: 'SUCCESS' }])).toEqual([
      { name: 'evil [31m name', result: 'passing' },
    ]);
    expect(namedChecks([{ name: 'x'.repeat(300), state: 'SUCCESS' }])[0]?.name).toHaveLength(100);
    const many = Array.from({ length: 50 }, (_, n) => ({ name: `check ${n}`, state: 'SUCCESS' }));
    expect(namedChecks(many)).toHaveLength(NAMED_CHECKS);
  });
});

describe("reading gh's answer", () => {
  it('reads an open, a merged and a closed pull request', () => {
    expect(parsePullRequest(answer())).toEqual({
      number: 41,
      url: PR,
      state: 'open',
      head: 'a'.repeat(40),
      checks: 'none',
    });
    expect(
      parsePullRequest(
        answer({
          state: 'MERGED',
          mergedAt: '2026-11-25T10:00:00Z',
          mergedBy: { login: 'dependabot[bot]' },
        }),
      ),
    ).toMatchObject({
      state: 'merged',
      merged_by: 'dependabot[bot]',
      merged_at: '2026-11-25T10:00:00Z',
    });
    expect(parsePullRequest(answer({ state: 'CLOSED' }))?.state).toBe('closed');
  });

  it('refuses an answer that is not a pull request on github.com', () => {
    expect(parsePullRequest('not json')).toBeUndefined();
    expect(parsePullRequest('{}')).toBeUndefined();
    expect(
      parsePullRequest(answer({ url: 'https://evil.example/acme/app/pull/41' })),
    ).toBeUndefined();
    expect(parsePullRequest(answer({ url: 'javascript:alert(1)' }))).toBeUndefined();
    expect(parsePullRequest(answer({ state: 'DRAFT' }))).toBeUndefined();
    expect(parsePullRequest(answer({ number: 0 }))).toBeUndefined();
  });

  it('leaves out a head or a login that is not one', () => {
    const read = parsePullRequest(
      answer({
        state: 'MERGED',
        headRefOid: 'main; rm -rf /',
        mergedBy: { login: '<script>alert(1)</script>' },
      }),
    );
    expect(read).toBeDefined();
    expect(read?.head).toBeUndefined();
    expect(read?.merged_by).toBeUndefined();
  });
});
