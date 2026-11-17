/**
 * The Action's `validate` mode (D12, D-133), run as its workflow runs it: a real repository
 * with a pull request's commits, the event file GitHub Actions writes, and a local server
 * standing in for GitHub's API. What the comment says, that it is kept rather than added
 * again, when it is not posted, and when the check fails.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { VALIDATE_MARKER } from '../../cli/github/validate.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const TOKEN = 'ghs_16C7e42F292c6912E7710c838347Ae178B4a';
const REPOSITORY = 'acme/ledger';

interface Comment {
  id: number;
  body: string;
  user: { type: string };
}

interface FakeGitHub {
  api: string;
  comments: Comment[];
  calls: string[];
  /** Answers every call after this with this status instead. */
  refuse(status: number): void;
}

let server: Server | undefined;

afterEach(async () => {
  // fetch keeps its connection open for the next call; closing it lets the server close now.
  server?.closeAllConnections();
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = undefined;
});

/** A stand-in for GitHub's issue comments API, for one pull request: number 7. */
async function fakeGitHub(): Promise<FakeGitHub> {
  const comments: Comment[] = [];
  const calls: string[] = [];
  let refusing: number | undefined;
  server = createServer((request, response) => {
    let text = '';
    request.on('data', (chunk: Buffer) => {
      text += chunk.toString('utf8');
    });
    request.on('end', () => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      calls.push(`${request.method} ${url.pathname}${url.search}`);
      const answer = (status: number, body?: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(body === undefined ? '' : JSON.stringify(body));
      };
      if (refusing !== undefined)
        return answer(refusing, { message: 'Resource not accessible by integration' });
      if (request.headers.authorization !== `Bearer ${TOKEN}`)
        return answer(401, { message: 'Bad credentials' });
      const list = `/repos/${REPOSITORY}/issues/7/comments`;
      if (request.method === 'GET' && url.pathname === list) {
        const page = Number(url.searchParams.get('page') ?? '1');
        const size = Number(url.searchParams.get('per_page') ?? '30');
        return answer(200, comments.slice((page - 1) * size, page * size));
      }
      if (request.method === 'POST' && url.pathname === list) {
        const comment = {
          id: 900 + comments.length,
          body: JSON.parse(text).body,
          user: { type: 'Bot' },
        };
        comments.push(comment);
        return answer(201, comment);
      }
      const one = /^\/repos\/acme\/ledger\/issues\/comments\/(\d+)$/.exec(url.pathname);
      const found = comments.find((comment) => comment.id === Number(one?.[1]));
      if (request.method === 'PATCH' && found !== undefined) {
        found.body = JSON.parse(text).body;
        return answer(200, found);
      }
      return answer(404, { message: 'Not Found' });
    });
  });
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return {
    api: `http://127.0.0.1:${port}`,
    comments,
    calls,
    refuse: (status) => {
      refusing = status;
    },
  };
}

interface PullRequest {
  title: string;
  base: string;
  head: string;
  fork?: boolean;
}

interface Repo {
  s: CliSession;
  home: string;
  run: string;
  base: string;
  /** Commits on the pull request's branch, and gives back its head. */
  commit(message: string): string;
  /** Runs the mode as the workflow does, for this pull request (or another event). */
  validate(
    pr: PullRequest | undefined,
    extra?: Record<string, string | undefined>,
    args?: string[],
  ): ReturnType<CliSession['clara']>;
  summary(): string;
  output(): string;
}

/**
 * A repository whose board has APP-1 and APP-2 to do, APP-3 done and the epic APP-4, with a
 * pull request branch off main.
 */
async function repo(api: string): Promise<Repo> {
  const s = cliSession({ git: true });
  const home = tempDir('clara-validate-');
  const run = tempDir('clara-validate-run-');
  const env = { CLARA_HOME: home };
  await s.ok(['init', '--yes', '--key', 'APP'], { env });
  await s.ok(['add', 'Sign in with email'], { env });
  await s.ok(['add', 'Reset a password'], { env });
  await s.ok(['add', 'Rate-limit sign-in attempts'], { env });
  await s.ok(['move', 'APP-3', 'done'], { env });
  await s.ok(['add', 'Accounts', '-t', 'epic'], { env });
  s.git('add', '-A');
  s.git('commit', '-q', '-m', 'Track the work on a Clara board');
  const base = s.git('rev-parse', 'HEAD').trim();
  s.git('switch', '-q', '-c', 'email-sign-in');
  writeFileSync(join(run, 'summary.md'), '');
  writeFileSync(join(run, 'output'), '');
  return {
    s,
    home,
    run,
    base,
    commit(message) {
      s.git('commit', '-q', '--allow-empty', '-m', message);
      return s.git('rev-parse', 'HEAD').trim();
    },
    validate(pr, extra = {}, args = []) {
      const event = join(run, 'event.json');
      if (pr !== undefined) {
        const own = { full_name: REPOSITORY };
        writeFileSync(
          event,
          JSON.stringify({
            action: 'synchronize',
            pull_request: {
              number: 7,
              title: pr.title,
              base: { sha: pr.base, ref: 'main', repo: own },
              head: {
                sha: pr.head,
                ref: 'email-sign-in',
                repo: pr.fork === true ? { full_name: 'grace/ledger' } : own,
              },
            },
          }),
        );
      } else {
        writeFileSync(event, JSON.stringify({ ref: 'refs/heads/main' }));
      }
      return s.clara([...args, 'github', 'action', 'validate'], {
        env: {
          CLARA_HOME: home,
          GITHUB_ACTIONS: 'true',
          GITHUB_REPOSITORY: REPOSITORY,
          GITHUB_EVENT_NAME: pr === undefined ? 'push' : 'pull_request',
          GITHUB_EVENT_PATH: event,
          GITHUB_REF: pr === undefined ? 'refs/heads/main' : 'refs/pull/7/merge',
          GITHUB_ACTOR: 'ada',
          GITHUB_API_URL: api,
          GITHUB_TOKEN: TOKEN,
          GITHUB_STEP_SUMMARY: join(run, 'summary.md'),
          GITHUB_OUTPUT: join(run, 'output'),
          ...extra,
        },
      });
    },
    summary: () => readFileSync(join(run, 'summary.md'), 'utf8'),
    output: () => readFileSync(join(run, 'output'), 'utf8'),
  };
}

describe('clara github action validate', () => {
  it('comments with what merging closes, from the title and the commits', async () => {
    const github = await fakeGitHub();
    const r = await repo(github.api);
    const first = r.commit('Send the sign-in link by email\n\nCloses APP-1.');
    const head = r.commit('Expire links after a day (fixes APP-1, fixes APP-3, fixes APP-9)');
    const result = await r.validate({ title: 'Email sign-in, closes APP-4', base: r.base, head });
    expect(result.err).toBe('');
    expect(result.code).toBe(0);

    expect(github.comments).toHaveLength(1);
    const body = github.comments[0]?.body ?? '';
    expect(body.startsWith(`${VALIDATE_MARKER}\n### Clara\n`)).toBe(true);
    expect(body).toContain(
      'Merging this pull request marks this ticket done, credited to whoever merges it:',
    );
    // APP-1 is named in two commits; the older is listed first.
    expect(body).toContain(
      `| \`APP-1\` | Sign in with email | Todo | \`${first.slice(0, 7)}\`, \`${head.slice(0, 7)}\` |`,
    );
    expect(body).toContain('- `APP-4` is an epic, which is done when all its tickets are.');
    expect(body).toContain('- `APP-3` is done already.');
    expect(body).toContain('- `APP-9` is not on the board, so merging closes nothing for it.');
    expect(body).toContain('The doctor found nothing wrong with the board.');
    expect(body).toContain(`, on \`${head.slice(0, 7)}\`</sub>`);
    expect(body).not.toContain('Only the title was read');
    // The summary holds the same report, and the outputs say what a later step can use.
    expect(r.summary()).toBe(body);
    expect(r.output()).toBe('closes=APP-1\nerrors=0\n');
    expect(result.out).toContain('Pull request #7 closes APP-1.');
    expect(result.out).toContain('The board is healthy.');
    expect(result.out).toContain('Comment on pull request #7: created.');
    expect(github.calls).toEqual([
      'GET /repos/acme/ledger/issues/7/comments?per_page=100&page=1',
      'POST /repos/acme/ledger/issues/7/comments',
    ]);
  });

  it('keeps one comment: unchanged when nothing changed, updated when something did', async () => {
    const github = await fakeGitHub();
    const r = await repo(github.api);
    const head = r.commit('Send the sign-in link by email');
    await r.validate({ title: 'Email sign-in', base: r.base, head });
    expect(github.comments[0]?.body).toContain(
      "Merging this pull request marks no ticket done. To have it close one, write `closes APP-12` in its title or in a commit's message.",
    );

    const again = await r.validate({ title: 'Email sign-in', base: r.base, head });
    expect(again.out).toContain('Comment on pull request #7: unchanged.');
    expect(github.calls.filter((call) => !call.startsWith('GET'))).toHaveLength(1);

    const later = r.commit('Expire links after a day, closes APP-1 and closes APP-2');
    const updated = await r.validate({ title: 'Email sign-in', base: r.base, head: later });
    expect(updated.out).toContain('Comment on pull request #7: updated.');
    expect(github.comments).toHaveLength(1);
    expect(github.calls.at(-1)).toBe('PATCH /repos/acme/ledger/issues/comments/900');
    expect(github.comments[0]?.body).toContain('marks these 2 tickets done');
    expect(r.output()).toContain('closes=APP-1 APP-2\n');
  });

  it('looks past the first page of comments, and leaves a person’s comment alone', async () => {
    const github = await fakeGitHub();
    const r = await repo(github.api);
    for (let i = 0; i < 100; i += 1) {
      github.comments.push({ id: 100 + i, body: `Looks good ${i}`, user: { type: 'User' } });
    }
    // A person quoting the marker does not make their comment Clara's.
    github.comments.push({ id: 300, body: `${VALIDATE_MARKER} mine`, user: { type: 'User' } });
    const head = r.commit('Send the sign-in link by email, closes APP-1');
    await r.validate({ title: 'Email sign-in', base: r.base, head });
    expect(github.comments.find((comment) => comment.id === 300)?.body).toBe(
      `${VALIDATE_MARKER} mine`,
    );
    expect(github.calls).toEqual([
      'GET /repos/acme/ledger/issues/7/comments?per_page=100&page=1',
      'GET /repos/acme/ledger/issues/7/comments?per_page=100&page=2',
      'POST /repos/acme/ledger/issues/7/comments',
    ]);
    // The second run finds its own comment on the second page.
    const r2 = await r.validate({ title: 'Email sign-in, closes APP-2', base: r.base, head });
    expect(r2.out).toContain('Comment on pull request #7: updated.');
    expect(github.comments).toHaveLength(102);
  });

  it('writes only the summary for a fork’s pull request, or without a token', async () => {
    const github = await fakeGitHub();
    const r = await repo(github.api);
    const head = r.commit('Send the sign-in link by email, closes APP-1');
    const fork = await r.validate({ title: 'Email sign-in', base: r.base, head, fork: true });
    expect(fork.code).toBe(0);
    expect(fork.out).toContain(
      "A pull request from a fork gets a token that cannot comment, so the job's summary holds the report.",
    );
    expect(r.summary()).toContain('| `APP-1` | Sign in with email |');

    const tokenless = await r.validate(
      { title: 'Email sign-in', base: r.base, head },
      { GITHUB_TOKEN: undefined },
    );
    expect(tokenless.out).toContain(
      "The Action has no token, so the job's summary holds the report.",
    );
    expect(github.calls).toEqual([]);
  });

  it('warns, and still passes, when GitHub refuses the comment', async () => {
    const github = await fakeGitHub();
    github.refuse(403);
    const r = await repo(github.api);
    const head = r.commit('Send the sign-in link by email');
    const result = await r.validate({ title: 'Email sign-in', base: r.base, head });
    expect(result.code).toBe(0);
    expect(result.out).toContain(
      '::warning::The comment was not posted: GitHub refused GET /repos/acme/ledger/issues/7/comments?per_page=100&page=1 with 403: Resource not accessible by integration',
    );
    expect(result.out).not.toContain(TOKEN);
    expect(r.summary()).toContain('### Clara');
  });

  it('fails the check when the doctor finds an error, and marks it on its file', async () => {
    const github = await fakeGitHub();
    const r = await repo(github.api);
    writeFileSync(join(r.s.dir, '.clara', 'tickets', 'APP-7.md'), '---\ntitle: [unclosed\n---\n');
    r.s.git('add', '-A');
    const head = r.commit('Add a ticket by hand');
    const result = await r.validate({ title: 'Email sign-in', base: r.base, head });
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/^::error file=\.clara\/tickets\/APP-7\.md::/mu);
    const body = github.comments[0]?.body ?? '';
    expect(body).toContain('on the board, so this check fails until they are fixed.');
    expect(body).toContain('| Error | `.clara/tickets/APP-7.md` |');
    expect(r.output()).toContain('errors=1\n');
  });

  it('reads the title alone when the checkout lacks the pull request’s commits', async () => {
    const github = await fakeGitHub();
    const r = await repo(github.api);
    const head = r.commit('Send the sign-in link by email, closes APP-2');
    // A shallow checkout has neither end of the range; a hash it does not have stands in.
    const missing = 'f'.repeat(40);
    const result = await r.validate({ title: 'Email sign-in, closes APP-1', base: missing, head });
    expect(result.code).toBe(0);
    const body = github.comments[0]?.body ?? '';
    expect(body).toContain('| `APP-1` | Sign in with email | Todo | the title |');
    expect(body).not.toContain('APP-2');
    expect(body).toContain('Only the title was read');
  });

  it('escapes ticket titles, which strangers write', async () => {
    const github = await fakeGitHub();
    const r = await repo(github.api);
    await r.s.ok(['add', 'Ping @octocat <img src=x onerror=alert(1)> | fixes #12'], {
      env: { CLARA_HOME: r.home },
    });
    r.s.git('add', '-A');
    const head = r.commit('Handle hostile titles, closes APP-5');
    await r.validate({ title: 'Hostile titles', base: r.base, head });
    const body = github.comments[0]?.body ?? '';
    expect(body).toContain(
      '| `APP-5` | Ping @​octocat &lt;img src=x onerror=alert\\(1\\)&gt; \\| fixes​ \\#12 |',
    );
    expect(body).not.toMatch(/<img|@octocat/u);
  });

  it('gives the report as JSON', async () => {
    const github = await fakeGitHub();
    const r = await repo(github.api);
    const head = r.commit('Send the sign-in link by email, closes APP-1');
    const result = await r.validate({ title: 'Email sign-in', base: r.base, head }, {}, ['--json']);
    expect(JSON.parse(result.out)).toEqual({
      pull_request: 7,
      head,
      named: [
        {
          id: 'APP-1',
          in: [head.slice(0, 7)],
          outcome: 'closes',
          title: 'Sign in with email',
          status: 'todo',
        },
      ],
      commits_read: true,
      key_read: true,
      doctor: { findings: [], errors: 0, warnings: 0 },
      comment: 'created',
    });
  });

  it('runs the doctor alone outside a pull request', async () => {
    const github = await fakeGitHub();
    const r = await repo(github.api);
    const result = await r.validate(undefined);
    expect(result.code).toBe(0);
    expect(result.out).toContain('The board is healthy.');
    expect(result.out).not.toContain('Pull request');
    expect(r.summary()).toContain('The doctor found nothing wrong with the board.');
    expect(github.calls).toEqual([]);
  });

  it('refuses pull_request_target, which checks out the base branch', async () => {
    const github = await fakeGitHub();
    const r = await repo(github.api);
    const head = r.commit('Send the sign-in link by email');
    const result = await r.validate(
      { title: 'Email sign-in', base: r.base, head },
      { GITHUB_EVENT_NAME: 'pull_request_target' },
    );
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('validate runs on pull_request, not pull_request_target');
    expect(github.calls).toEqual([]);
  });

  it('refuses to run outside GitHub Actions, and a mode there is not', async () => {
    const s = cliSession({ git: true });
    const env = { CLARA_HOME: tempDir('clara-validate-') };
    await s.ok(['init', '--yes', '--key', 'APP'], { env });
    const outside = await s.clara(['github', 'action', 'validate'], { env });
    expect(outside.code).not.toBe(0);
    expect(outside.err).toContain('runs as a step of a GitHub Actions workflow');
    const unknown = await s.clara(['github', 'action', 'validat'], {
      env: { ...env, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: REPOSITORY },
    });
    expect(unknown.code).not.toBe(0);
    expect(unknown.err).toContain('"validat" is not a mode of Clara\'s GitHub Action.');
    expect(unknown.err).toContain('Did you mean validate?');
  });
});
