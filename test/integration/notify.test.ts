/**
 * The board's webhooks end to end (SPEC D14): a command, `clara serve` and `clara mcp` each
 * send what a change asks for once the board's webhooks are trusted, nothing before, and a
 * webhook that fails is a warning that never shows its address. `clara notify test` sends each
 * one a message saying it is a test. Every webhook here is on this machine.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { KEY_HEADER } from '../../server/http.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { call, stdioClient } from '../helpers/mcp.js';
import { type LocalWebhook, localWebhook, type WebhookOptions } from '../helpers/webhook.js';

const hooks: LocalWebhook[] = [];
afterEach(async () => {
  await Promise.all(hooks.splice(0).map((hook) => hook.close()));
});

async function hook(options: WebhookOptions = {}): Promise<LocalWebhook> {
  const made = await localWebhook(options);
  hooks.push(made);
  return made;
}

/** A board whose `notify` is these targets, trusted on this machine unless told otherwise. */
async function board(notify: unknown[], options: { trusted?: boolean } = {}): Promise<CliSession> {
  const s = cliSession();
  await s.ok(['init', '--yes', '--key', 'APP', '--name', 'Ledger']);
  await s.ok(['config', 'notify', JSON.stringify(notify)]);
  if (options.trusted !== false) await s.ok(['trust', '--yes']);
  return s;
}

const texts = (webhook: LocalWebhook) =>
  webhook.posts.map((post) => (post.body as { text: string }).text);

describe('notify', () => {
  it('sends nothing until the webhooks are trusted, and then one message per change', async () => {
    const slack = await hook();
    const s = await board(
      [{ on: ['created', 'blocked'], webhook: 'env:SLACK_HOOK', format: 'slack' }],
      { trusted: false },
    );
    const env = { SLACK_HOOK: slack.url };
    const untrusted = await s.clara(['add', 'Refunds'], { env });
    expect(untrusted.code).toBe(0);
    expect(untrusted.err).toContain(
      "warning: notify target 1 (the address in SLACK_HOOK) was not sent: this board's webhooks are not trusted on this machine.",
    );
    expect(slack.posts).toEqual([]);

    const listed = await s.ok(['trust']);
    expect(listed).toContain('sends its events to 1 webhook');
    expect(listed).toContain('env:SLACK_HOOK as slack, on created, blocked');
    await s.ok(['trust', '--yes']);

    const added = await s.clara(['add', 'Chargebacks', '--json'], { env });
    expect(added.err).toBe('');
    expect(texts(slack)).toEqual(['*Ledger (APP)*\n• APP-2 ada-lovelace created: "Chargebacks"']);
    // A change the target does not wait for sends nothing.
    await s.ok(['edit', 'APP-2', '--priority', 'p1'], { env });
    expect(slack.posts).toHaveLength(1);
  });

  it('asks again once the webhooks change, and keeps the commands trusted apart', async () => {
    const first = await hook();
    const s = await board([{ on: ['created'], webhook: first.url, format: 'json' }]);
    await s.ok(['add', 'Refunds']);
    expect(first.posts).toHaveLength(1);
    await s.ok([
      'config',
      'notify',
      JSON.stringify([{ on: ['created'], webhook: `${first.url}x`, format: 'json' }]),
    ]);
    const changed = await s.clara(['add', 'Chargebacks']);
    expect(changed.err).toContain('not trusted on this machine');
    expect(first.posts).toHaveLength(1);
  });

  it('warns once when a webhook fails, never with its address, and the change stands', async () => {
    const refusing = await hook({ status: 410 });
    const s = await board([{ on: ['created'], webhook: refusing.url, format: 'discord' }]);
    const result = await s.clara(['add', 'Refunds']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('Created APP-1');
    expect(result.err.trim()).toMatch(
      /^warning: notify target 1 \(http:\/\/127\.0\.0\.1:\d+\/…\) was not sent: It refused the message with 410\.$/,
    );
    expect(result.err + result.out).not.toContain(refusing.secret);
    expect(JSON.parse(await s.ok(['list', '--json'])).tickets).toHaveLength(1);
  });

  it('says an address missing from the environment, and sends the others', async () => {
    const json = await hook();
    const s = await board([
      { on: ['created'], webhook: 'env:NOT_SET_HOOK', format: 'slack' },
      { on: ['created'], webhook: json.url, format: 'json' },
    ]);
    const result = await s.clara(['add', 'Refunds']);
    expect(result.code).toBe(0);
    expect(result.err).toContain(
      'warning: notify target 1 (the address in NOT_SET_HOOK) was not sent: NOT_SET_HOOK is not set in the environment.',
    );
    expect(json.posts).toHaveLength(1);
    expect(json.posts[0]?.body).toMatchObject({
      board: { key: 'APP', name: 'Ledger' },
      events: [{ kind: 'created', ticket: 'APP-1', data: { title: 'Refunds' } }],
    });
  });

  it('sends what a change made from the page asks for, as clara serve runs', async () => {
    const telegram = await hook();
    const s = await board([
      { on: ['in_progress'], webhook: `${telegram.url}?chat_id=42`, format: 'telegram' },
    ]);
    await s.ok(['add', 'Refunds']);
    const result = await s.clara(['serve', '--port', '0', '--json'], {
      until: async (printed) => {
        const started = JSON.parse(printed()) as { url: string; link: string };
        const key = new URL(started.link).hash.slice('#key='.length);
        const response = await fetch(`${started.url}api/ops/ticket.move`, {
          method: 'POST',
          body: JSON.stringify({ id: 'APP-1', to: 'in_progress' }),
          headers: {
            origin: `http://${new URL(started.url).host}`,
            'content-type': 'application/json',
            [KEY_HEADER]: key,
          },
        });
        expect((await response.json()).ok).toBe(true);
        await telegram.received(1);
      },
    });
    expect(result.code, result.err).toBe(0);
    expect(telegram.posts[0]?.path).toBe(`${telegram.secret}?chat_id=42`);
    expect(telegram.posts[0]?.body).toEqual({
      chat_id: '42',
      text: 'Ledger (APP)\n• APP-1 ada-lovelace moved to in progress',
      link_preview_options: { is_disabled: true },
    });
  });

  it('sends what an agent changes through clara mcp', async () => {
    const json = await hook();
    const s = await board([{ on: ['claimed', 'mentioned'], webhook: json.url, format: 'json' }]);
    await s.ok(['add', 'Refunds']);
    const mcp = await stdioClient({ cwd: s.dir, args: ['mcp', '--as', 'agent:claude'] });
    const claimed = await call(mcp.client, 'clara_claim', { id: 'APP-1' });
    expect(claimed.isError, claimed.text).toBe(false);
    expect(await mcp.close()).toBe(0);
    expect(json.posts).toHaveLength(1);
    expect(json.posts[0]?.body).toMatchObject({
      events: [{ kind: 'claimed', ticket: 'APP-1', actor: 'agent:claude' }],
    });
    expect(mcp.stderr()).not.toContain('warning');
  });
});

describe('clara notify test', () => {
  it('says there is nothing to test on a board with no webhooks', async () => {
    const s = cliSession();
    await s.ok(['init', '--yes', '--key', 'APP', '--name', 'Ledger']);
    expect(await s.ok(['notify', 'test'])).toContain(
      'This board has no webhooks, so there is nothing to test.',
    );
  });

  it('sends every webhook a test, says which took it, and fails when one did not', async () => {
    const slack = await hook();
    const refusing = await hook({ status: 404 });
    const s = await board([
      { on: ['blocked', 'in_review'], webhook: slack.url, format: 'slack' },
      { on: ['created'], webhook: refusing.url, format: 'discord' },
    ]);
    const result = await s.clara(['notify', 'test']);
    expect(result.code).toBe(1);
    expect(texts(slack)).toEqual([
      '*Ledger (APP)*\nA test from Clara: this webhook is sent blocked, in_\u200breview.',
    ]);
    expect(result.out).toMatch(/ {2}1 {2}http:\/\/127\.0\.0\.1:\d+\/… {2}sent\n/);
    expect(result.out).toMatch(
      / {2}2 {2}http:\/\/127\.0\.0\.1:\d+\/… {2}not sent: It refused the message with 404\.\n/,
    );
    expect(result.out).toContain('1 webhook did not take the test message.');
    expect(result.out + result.err).not.toContain(slack.secret);
  });

  it('tests the one webhook --target names, as JSON when asked', async () => {
    const one = await hook();
    const two = await hook();
    const s = await board([
      { on: ['created'], webhook: one.url, format: 'json' },
      { on: ['created'], webhook: two.url, format: 'json' },
    ]);
    const out = JSON.parse(await s.ok(['notify', 'test', '--target', '2', '--json']));
    expect(out.sent).toEqual([{ target: 2, to: expect.stringMatching(/…$/), sent: true }]);
    expect(one.posts).toEqual([]);
    expect(two.posts[0]?.body).toMatchObject({ test: true, events: [] });
    const wrong = await s.clara(['notify', 'test', '--target', '3']);
    expect(wrong.code).not.toBe(0);
    expect(wrong.err).toContain('--target is the number of a webhook in "notify", from 1 to 2.');
  });

  it('asks before sending to webhooks not yet trusted, and sends nothing when refused', async () => {
    const slack = await hook();
    const s = await board([{ on: ['created'], webhook: slack.url, format: 'slack' }], {
      trusted: false,
    });
    const refused = await s.clara(['notify', 'test']);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      'The webhooks in this board have not been trusted on this machine.',
    );
    expect(slack.posts).toEqual([]);
    s.answers.push('y');
    const asked = await s.clara(['notify', 'test'], { tty: true });
    expect(asked.code, asked.err).toBe(0);
    expect(slack.posts).toHaveLength(1);
  });

  it('warns about a name in on that no event has', async () => {
    const json = await hook();
    const s = await board([{ on: ['createdd'], webhook: json.url, format: 'json' }]);
    const result = await s.clara(['notify', 'test']);
    expect(result.err).toContain(
      'notify target 1 waits for "createdd", which is no event, so it is never sent; did you mean "created"?',
    );
  });
});
