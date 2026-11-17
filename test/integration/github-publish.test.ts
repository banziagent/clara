/**
 * The Action's `publish` mode (D12, D-133), run as its workflow runs it: the board built as a
 * website with its badge, and a local server standing in for GitHub's Pages API. The site is
 * always built; `deploy` is true only when GitHub would take it.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';
import { webBuild } from '../helpers/web.js';

const TOKEN = 'ghs_9pQ2r7Xc41LmZb8Kd03Fw6Ty5Hs2Na1Ve7Ju';
const REPOSITORY = 'acme/ledger';

let server: Server | undefined;

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = undefined;
});

/** A stand-in for `GET /repos/acme/ledger/pages`, answering with `status` and `body`. */
async function fakePages(status: number, body: unknown): Promise<{ api: string; calls: string[] }> {
  const calls: string[] = [];
  server = createServer((request, response) => {
    calls.push(`${request.method} ${request.url}`);
    const ok =
      request.method === 'GET' &&
      request.url === `/repos/${REPOSITORY}/pages` &&
      request.headers.authorization === `Bearer ${TOKEN}`;
    response.writeHead(ok ? status : 404, { 'content-type': 'application/json' });
    response.end(JSON.stringify(ok ? body : { message: 'Not Found' }));
  });
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return { api: `http://127.0.0.1:${port}`, calls };
}

interface Board {
  s: CliSession;
  run: string;
  publish(
    api: string,
    extra?: Record<string, string | undefined>,
    args?: string[],
  ): ReturnType<CliSession['clara']>;
  summary(): string;
  output(): string;
}

/** A board with a sprint under way: one of its two tickets done. */
async function board(): Promise<Board> {
  const s = cliSession();
  await s.ok(['init', '--yes', '--key', 'APP', '--name', 'Ledger']);
  await s.ok(['sprint', 'create', 'Sign-in week', '--start', '2026-11-16', '--end', '2026-11-27']);
  await s.ok(['add', 'Send sign-in links by email', '--sprint', 'S1', '--points', '3']);
  await s.ok(['add', 'Expire sign-in links', '--sprint', 'S1', '--points', '2']);
  await s.ok(['sprint', 'start', 'S1']);
  await s.ok(['move', '1', 'done']);
  const run = tempDir('clara-publish-run-');
  writeFileSync(join(run, 'summary.md'), '');
  writeFileSync(join(run, 'output'), '');
  const build = webBuild();
  return {
    s,
    run,
    publish: (api, extra = {}, args = []) =>
      s.clara([...args, 'github', 'action', 'publish'], {
        webBuild: build,
        env: {
          GITHUB_ACTIONS: 'true',
          GITHUB_REPOSITORY: REPOSITORY,
          GITHUB_EVENT_NAME: 'push',
          GITHUB_REF: 'refs/heads/main',
          GITHUB_API_URL: api,
          GITHUB_TOKEN: TOKEN,
          GITHUB_STEP_SUMMARY: join(run, 'summary.md'),
          GITHUB_OUTPUT: join(run, 'output'),
          ...extra,
        },
      }),
    summary: () => readFileSync(join(run, 'summary.md'), 'utf8'),
    output: () => readFileSync(join(run, 'output'), 'utf8'),
  };
}

describe('clara github action publish', () => {
  it('builds the board and its badge, and deploys when Pages publishes from Actions', async () => {
    const pages = await fakePages(200, {
      build_type: 'workflow',
      html_url: 'https://acme.github.io/ledger/',
    });
    const b = await board();
    const result = await b.publish(pages.api);
    expect(result.code).toBe(0);
    expect(result.out).toBe(
      [
        'Built the board into _site: 2 tickets, and its badge: Sign-in week: 3 of 5 points.',
        'GitHub Pages is on; the next steps publish it to https://acme.github.io/ledger/.',
        '',
      ].join('\n'),
    );
    expect(b.output()).toBe('deploy=true\npath=_site\n');
    expect(existsSync(join(b.s.dir, '_site', 'index.html'))).toBe(true);
    const badge = readFileSync(join(b.s.dir, '_site', 'badge.svg'), 'utf8');
    expect(badge).toMatch(/^<svg /);
    expect(badge).toContain('3 of 5 points');
    expect(b.summary()).toContain('The next steps publish it to GitHub Pages');
    expect(pages.calls).toEqual([`GET /repos/${REPOSITORY}/pages`]);
    expect(`${result.out}${result.err}${b.summary()}${b.output()}`).not.toContain(TOKEN);
  });

  it('builds and does not deploy when Pages is off, and says how to turn it on', async () => {
    const pages = await fakePages(404, { message: 'Not Found' });
    const b = await board();
    const result = await b.publish(pages.api);
    expect(result.code).toBe(0);
    expect(result.out).toContain('::notice::GitHub Pages is not on for this repository');
    expect(result.out).toContain('choose GitHub Actions as the source');
    expect(b.output()).toBe('deploy=false\npath=_site\n');
    expect(existsSync(join(b.s.dir, '_site', 'index.html'))).toBe(true);
  });

  it('does not deploy over a site published from a branch', async () => {
    const pages = await fakePages(200, {
      build_type: 'legacy',
      html_url: 'https://acme.github.io/ledger/',
    });
    const b = await board();
    const result = await b.publish(pages.api);
    expect(result.code).toBe(0);
    expect(result.out).toContain('publishes this repository from a branch');
    expect(b.output()).toContain('deploy=false');
  });

  it("builds a pull request's board without asking GitHub anything", async () => {
    const pages = await fakePages(200, { build_type: 'workflow' });
    const b = await board();
    const result = await b.publish(pages.api, { GITHUB_EVENT_NAME: 'pull_request' });
    expect(result.code).toBe(0);
    expect(result.out).toContain("A pull request's board is built to check it, not published.");
    expect(pages.calls).toEqual([]);
    expect(b.output()).toContain('deploy=false');
  });

  it('builds and does not deploy without a token', async () => {
    const pages = await fakePages(200, { build_type: 'workflow' });
    const b = await board();
    const result = await b.publish(pages.api, { GITHUB_TOKEN: undefined });
    expect(result.code).toBe(0);
    expect(result.out).toContain('no token to ask GitHub whether Pages is on');
    expect(pages.calls).toEqual([]);
  });

  it('says why when GitHub refuses, without failing the build', async () => {
    const pages = await fakePages(403, { message: 'Resource not accessible by integration' });
    const b = await board();
    const result = await b.publish(pages.api);
    expect(result.code).toBe(0);
    expect(result.out).toContain('The site was built and not published:');
    expect(b.output()).toContain('deploy=false');
    expect(`${result.out}${result.err}`).not.toContain(TOKEN);
  });

  it('builds into the folder --out names, and reports as JSON', async () => {
    const pages = await fakePages(200, { build_type: 'workflow' });
    const b = await board();
    const result = await b.publish(pages.api, {}, ['--json']);
    expect(result.code).toBe(0);
    const again = await b.s.clara(['--json', 'github', 'action', 'publish', '--out', 'public'], {
      webBuild: webBuild(),
      env: {
        GITHUB_ACTIONS: 'true',
        GITHUB_REPOSITORY: REPOSITORY,
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_API_URL: pages.api,
        GITHUB_TOKEN: TOKEN,
        GITHUB_OUTPUT: join(b.run, 'output'),
      },
    });
    expect(again.code).toBe(0);
    const report = JSON.parse(again.out) as Record<string, unknown>;
    expect(report).toMatchObject({
      tickets: 2,
      badge: { label: 'Sign-in week', value: '3 of 5 points' },
      deploy: true,
      url: null,
    });
    expect(report.folder).toBe(join(b.s.dir, 'public'));
    expect(existsSync(join(b.s.dir, 'public', 'badge.svg'))).toBe(true);
    expect(b.output()).toContain('path=public\n');
  });
});
