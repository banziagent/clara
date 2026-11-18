/**
 * What the Action reads from a GitHub Actions run, and what it writes back to it (D-133): the
 * run's variables, its event, the summary and outputs, workflow commands, and the token handed
 * to git for one command without being written anywhere.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTIONS_BOT,
  actionsRun,
  addSummary,
  annotation,
  botIdentity,
  eventPayload,
  gitCredentials,
  refBranch,
  setOutput,
} from '../../../cli/github/actions.js';
import { tempDir } from '../../helpers/tmp.js';

const RUN = {
  GITHUB_ACTIONS: 'true',
  GITHUB_REPOSITORY: 'acme/ledger',
  GITHUB_EVENT_NAME: 'pull_request',
  GITHUB_REF: 'refs/pull/7/merge',
  GITHUB_ACTOR: 'ada',
  GITHUB_TOKEN: 'ghs_16C7e42F292c6912E7710c838347Ae178B4a',
};

describe('actionsRun', () => {
  it('reads the run GitHub Actions describes, with GitHub.com where nothing says otherwise', () => {
    expect(actionsRun(RUN)).toEqual({
      repository: 'acme/ledger',
      server: 'https://github.com',
      api: 'https://api.github.com',
      event: 'pull_request',
      eventPath: undefined,
      ref: 'refs/pull/7/merge',
      actor: 'ada',
      token: RUN.GITHUB_TOKEN,
      tokens: ['GITHUB_TOKEN'],
      summary: undefined,
      output: undefined,
    });
  });

  it('takes a GitHub Enterprise Server’s addresses, and who started a run again', () => {
    const run = actionsRun({
      ...RUN,
      GITHUB_SERVER_URL: 'https://ghe.example.com/',
      GITHUB_API_URL: 'https://ghe.example.com/api/v3/',
      GITHUB_TRIGGERING_ACTOR: 'grace',
      GITHUB_TOKEN: '  ',
    });
    expect(run).toMatchObject({
      server: 'https://ghe.example.com',
      api: 'https://ghe.example.com/api/v3',
      actor: 'grace',
      token: undefined,
    });
  });

  it('refuses to run anywhere but in GitHub Actions', () => {
    for (const env of [
      {},
      { ...RUN, GITHUB_ACTIONS: 'false' },
      { ...RUN, GITHUB_REPOSITORY: '' },
    ]) {
      expect(() => actionsRun(env)).toThrow(/runs as a step of a GitHub Actions workflow/u);
    }
  });

  it('takes only a repository name that is safe in an API path', () => {
    for (const name of ['acme/ledger', 'a/b.c', 'Acme-1/.github', 'x/..y']) {
      expect(actionsRun({ ...RUN, GITHUB_REPOSITORY: name }).repository).toBe(name);
    }
    for (const name of [
      'acme',
      'acme/..',
      'acme/.',
      'acme/a/b',
      'acme/a?x=1',
      '-acme/a',
      'acme/a b',
    ]) {
      expect(() => actionsRun({ ...RUN, GITHUB_REPOSITORY: name }), name).toThrow(
        /not a repository's owner\/name/u,
      );
    }
  });
});

describe('the run’s files', () => {
  it('reads the event, and says so when it cannot', () => {
    const dir = tempDir('clara-actions-');
    const event = join(dir, 'event.json');
    writeFileSync(event, '{"number":7}');
    expect(eventPayload(actionsRun({ ...RUN, GITHUB_EVENT_PATH: event }))).toEqual({ number: 7 });
    expect(eventPayload(actionsRun(RUN))).toBeUndefined();
    writeFileSync(event, '{"number":');
    expect(() => eventPayload(actionsRun({ ...RUN, GITHUB_EVENT_PATH: event }))).toThrow(
      /could not be read/u,
    );
  });

  it('adds to the summary and sets outputs, each value on one line', () => {
    const dir = tempDir('clara-actions-');
    const summary = join(dir, 'summary.md');
    const output = join(dir, 'output');
    const run = actionsRun({ ...RUN, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output });
    addSummary(run, '## Clara');
    addSummary(run, 'Closes APP-3.\n');
    setOutput(run, 'deploy', 'true');
    setOutput(run, 'closes', 'APP-3\nAPP-4\r\nevil=1');
    expect(readFileSync(summary, 'utf8')).toBe('## Clara\nCloses APP-3.\n');
    expect(readFileSync(output, 'utf8')).toBe('deploy=true\ncloses=APP-3 APP-4 evil=1\n');
    // Without the files, there is nothing to write to and nothing fails.
    addSummary(actionsRun(RUN), 'ignored');
    setOutput(actionsRun(RUN), 'ignored', 'x');
  });

  it('writes workflow commands that end where they should', () => {
    expect(annotation('error', 'Conflict markers\n::warning::forged', 'tickets/A,1:2.md')).toBe(
      '::error file=tickets/A%2C1%3A2.md::Conflict markers%0A::warning::forged',
    );
    expect(annotation('notice', '100% done')).toBe('::notice::100%25 done');
  });

  it('reads the branch a ref names', () => {
    expect(refBranch('refs/heads/main')).toBe('main');
    expect(refBranch('refs/heads/release/1.2')).toBe('release/1.2');
    expect(refBranch('refs/tags/v1.0.0')).toBeUndefined();
    expect(refBranch('refs/pull/7/merge')).toBeUndefined();
    expect(refBranch(undefined)).toBeUndefined();
  });
});

describe('git’s environment', () => {
  it('gives git the token for the server only, as a header, in its environment', () => {
    const env = gitCredentials(actionsRun(RUN));
    expect(env).toEqual({
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${RUN.GITHUB_TOKEN}`).toString('base64')}`,
    });
    expect(JSON.stringify(env)).not.toContain(RUN.GITHUB_TOKEN);
    expect(gitCredentials(actionsRun({ ...RUN, GITHUB_TOKEN: '' }))).toEqual({});
  });

  it('commits as the Actions bot', () => {
    expect(botIdentity()).toEqual({
      GIT_AUTHOR_NAME: ACTIONS_BOT.name,
      GIT_AUTHOR_EMAIL: ACTIONS_BOT.email,
      GIT_COMMITTER_NAME: 'github-actions[bot]',
      GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
    });
  });
});
