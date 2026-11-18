/**
 * The Action's `digest` mode (D12, D-133), run as its scheduled workflow runs it: the standup
 * or the sprint's summary posted to a webhook on this machine. A repository without the
 * secret has a green run, and the secret's address is never printed, whatever happens.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type CliResult, type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

let server: Server | undefined;

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = undefined;
});

interface Webhook {
  url: string;
  posts: { headers: Record<string, unknown>; body: unknown }[];
}

/** A webhook on this machine that answers each post with `status`. */
async function webhook(status = 204): Promise<Webhook> {
  const posts: Webhook['posts'] = [];
  server = createServer((request, response) => {
    let text = '';
    request.on('data', (chunk: Buffer) => {
      text += chunk.toString('utf8');
    });
    request.on('end', () => {
      posts.push({ headers: request.headers, body: JSON.parse(text) });
      response.writeHead(status);
      response.end();
    });
  });
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/hooks/secret-path-4b1e`, posts };
}

interface Board {
  s: CliSession;
  /** Runs the mode as the scheduled workflow does, with these arguments after `digest`. */
  digest(secret: string | undefined, after?: string[]): Promise<CliResult>;
  summary(): string;
  output(): string;
}

/** A board whose sprint has one ticket done, one blocked on a question and one not started. */
async function board(options: { sprint?: boolean } = {}): Promise<Board> {
  const s = cliSession();
  await s.ok(['init', '--yes', '--key', 'APP', '--name', 'Ledger']);
  if (options.sprint !== false) {
    await s.ok([
      'sprint',
      'create',
      'Sign-in week',
      '--start',
      '2026-11-16',
      '--end',
      '2026-11-27',
      '--goal',
      'People sign in by email',
    ]);
  }
  const sprint = options.sprint === false ? [] : ['--sprint', 'S1'];
  await s.ok(['add', 'Send sign-in links by email', ...sprint, '--points', '3']);
  await s.ok(['add', 'Expire sign-in links', ...sprint, '--points', '2']);
  await s.ok(['add', 'Rate-limit sign-in attempts <!channel> @here', ...sprint]);
  if (options.sprint !== false) await s.ok(['sprint', 'start', 'S1']);
  await s.ok(['move', '1', 'done']);
  await s.ok(['claim', '2']);
  await s.ok(['block', '2', 'Waiting on the mail provider', '--question', 'Keep links an hour?']);
  const run = tempDir('clara-digest-run-');
  writeFileSync(join(run, 'summary.md'), '');
  writeFileSync(join(run, 'output'), '');
  return {
    s,
    digest: (secret, after = []) =>
      s.clara(['github', 'action', 'digest', ...after], {
        env: {
          GITHUB_ACTIONS: 'true',
          GITHUB_REPOSITORY: 'acme/ledger',
          GITHUB_EVENT_NAME: 'schedule',
          GITHUB_STEP_SUMMARY: join(run, 'summary.md'),
          GITHUB_OUTPUT: join(run, 'output'),
          CLARA_WEBHOOK_URL: secret,
        },
      }),
    summary: () => readFileSync(join(run, 'summary.md'), 'utf8'),
    output: () => readFileSync(join(run, 'output'), 'utf8'),
  };
}

describe('clara github action digest', () => {
  it('posts the standup to the webhook, as plain text and the report as JSON', async () => {
    const hook = await webhook();
    const b = await board();
    const result = await b.digest(hook.url);
    expect(result.code).toBe(0);
    expect(result.out).toBe('Posted the standup to the webhook.\n');
    expect(b.output()).toBe('posted=true\n');
    expect(hook.posts).toHaveLength(1);
    const body = hook.posts[0]?.body as { text: string; clara: { kind: string } };
    expect(hook.posts[0]?.headers['content-type']).toBe('application/json');
    expect(body.clara.kind).toBe('standup');
    expect(body.text.split('\n')).toEqual([
      'Ledger: standup for the last 24h',
      '',
      'Done (1)',
      '• APP-1 Send sign-in links by email',
      '',
      'Blocked (1)',
      '• APP-2 Expire sign-in links (ada-lovelace; Keep links an hour?)',
    ]);
    expect(b.summary()).toContain('### Clara digest');
    expect(b.summary()).toContain('Posted to the webhook.');
    expect(`${result.out}${result.err}${b.summary()}`).not.toContain('secret-path-4b1e');
  });

  it("posts the sprint's summary, with its goal and progress", async () => {
    const hook = await webhook(200);
    const b = await board();
    const result = await b.digest(hook.url, ['--digest', 'sprint']);
    expect(result.code).toBe(0);
    expect(result.out).toBe("Posted the sprint's summary to the webhook.\n");
    const body = hook.posts[0]?.body as { text: string };
    expect(body.text.split('\n')).toEqual([
      'Ledger: Sign-in week',
      'Goal: People sign in by email',
      '1 of 3 tickets done, 3 of 5 points; it ends on 2026-11-27.',
      '',
      'Blocked (1)',
      '• APP-2 Expire sign-in links (ada-lovelace; Keep links an hour?)',
      '',
      'Not started (1)',
      // A plain webhook may be a chat that reads these as pings, so they are defused.
      '• APP-3 Rate-limit sign-in attempts <\u200b!channel> @\u200bhere',
    ]);
  });

  it('writes the preview into the summary as escaped Markdown', async () => {
    const b = await board();
    const result = await b.digest(undefined, ['--digest', 'sprint']);
    expect(result.code).toBe(0);
    const summary = b.summary();
    expect(summary).toContain('**Ledger\\: Sign\\-in week**');
    expect(summary).toContain('APP\\-3 Rate\\-limit sign\\-in attempts &lt;\\!channel&gt;');
    expect(summary).not.toContain('<!channel>');
    expect(summary).not.toMatch(/(^|\s)@here/u);
  });

  it('posts nothing and passes when the repository has no webhook secret', async () => {
    const b = await board();
    for (const secret of [undefined, '', '   ']) {
      const result = await b.digest(secret);
      expect(result.code).toBe(0);
      expect(result.out).toContain('::notice::The digest was not posted: there is no');
    }
    expect(b.output()).toBe('posted=false\n'.repeat(3));
    expect(b.summary()).toContain('Not posted: the repository has no CLARA_WEBHOOK_URL secret.');
  });

  it('says so and posts nothing when no sprint is running', async () => {
    const hook = await webhook();
    const b = await board({ sprint: false });
    const result = await b.digest(hook.url, ['--digest', 'sprint']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('No sprint is running, so there is no sprint summary to post.');
    expect(hook.posts).toEqual([]);
  });

  it('refuses an address that is not https, without printing it', async () => {
    const b = await board();
    const secret = 'http://chat.example.org/hooks/secret-path-4b1e';
    const result = await b.digest(secret);
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('not an https address');
    expect(`${result.out}${result.err}${b.summary()}`).not.toContain('secret-path-4b1e');
    expect(`${result.out}${result.err}`).not.toContain('chat.example.org');
  });

  it('fails with WEBHOOK_ERROR when the webhook is gone, without printing its address', async () => {
    const hook = await webhook(404);
    const b = await board();
    const result = await b.digest(hook.url);
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('The webhook refused the digest with 404.');
    expect(result.err).toContain('make a new one in the chat');
    expect(`${result.out}${result.err}${b.summary()}`).not.toContain('secret-path-4b1e');
  });

  it('fails with WEBHOOK_ERROR when nothing answers, without printing its address', async () => {
    const hook = await webhook();
    const url = hook.url;
    server?.close();
    server = undefined;
    const b = await board();
    const result = await b.digest(url);
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('The webhook could not be reached');
    expect(`${result.out}${result.err}`).not.toContain('secret-path-4b1e');
    expect(`${result.out}${result.err}`).not.toContain(url.split('/')[2]);
  });

  it('refuses a digest that is neither the standup nor the sprint', async () => {
    const b = await board();
    const result = await b.digest(undefined, ['--digest', 'weekly']);
    expect(result.code).not.toBe(0);
    expect(result.err).toMatch(/standup|sprint/u);
  });

  it('reports what it would post as JSON', async () => {
    const b = await board();
    const result = await b.s.clara(['--json', 'github', 'action', 'digest'], {
      env: { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'acme/ledger' },
    });
    expect(result.code).toBe(0);
    const report = JSON.parse(result.out) as {
      posted: boolean;
      digest: { kind: string; sections: { heading: string }[] };
    };
    expect(report.posted).toBe(false);
    expect(report.digest.kind).toBe('standup');
    expect(report.digest.sections.map((entry) => entry.heading)).toEqual(['Done', 'Blocked']);
  });
});
