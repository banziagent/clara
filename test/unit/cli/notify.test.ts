/**
 * The board's webhooks (SPEC D14): the body each format is sent, one message per target and
 * change, `env:` read when sending, trust asked first, and the address never said, whatever
 * goes wrong. Every post goes to a webhook on this machine.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { deliver, notifier, notifyBody, targetName, webhookAddress } from '../../../cli/notify.js';
import { notifyToTrust, trustStore } from '../../../library/conductor/trust.js';
import { isClaraError } from '../../../library/errors.js';
import type { Config, Event, NotifyTarget } from '../../../library/model/types.js';
import { makeConfig } from '../../helpers/factory.js';
import { tempDir } from '../../helpers/tmp.js';
import { type LocalWebhook, localWebhook, type WebhookOptions } from '../../helpers/webhook.js';

const hooks: LocalWebhook[] = [];
afterEach(async () => {
  await Promise.all(hooks.splice(0).map((hook) => hook.close()));
});

async function hook(options: WebhookOptions = {}): Promise<LocalWebhook> {
  const made = await localWebhook(options);
  hooks.push(made);
  return made;
}

const texts = (webhook: LocalWebhook) =>
  webhook.posts.map((post) => (post.body as { text: string }).text);

let next = 0;
function event(kind: string, data: Record<string, unknown>, ticket = 'APP-1'): Event {
  return {
    v: 1,
    id: `01J${String(next++).padStart(23, '0')}`,
    ts: '2026-11-24T09:00:00Z',
    actor: 'agent:claude',
    kind,
    ticket,
    data,
  };
}

const BLOCKED = event('blocked', { question: 'Which bank does the *refund* go to? @here' });
const REVIEW = event('completed', { from: 'in_progress', to: 'in_review', summary: 'Done' });
const MADE = event('created', { title: 'Refunds', status: 'todo' });

function config(notify: NotifyTarget[]): Config {
  return makeConfig({ key: 'APP', name: 'Ledger <prod>', notify });
}

/** A notifier for a board in `root`, trusted unless told otherwise, and what it said. */
function notifierFor(
  board: Config,
  options: { trusted?: boolean; env?: Record<string, string>; timeoutMs?: number } = {},
) {
  const home = tempDir();
  const root = tempDir();
  if (options.trusted !== false) trustStore(home).grant(root, notifyToTrust(board), new Date());
  const said: string[] = [];
  const sending = notifier({
    root,
    home,
    env: options.env ?? {},
    report: (text) => said.push(text),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  return { sending, said };
}

describe('notifyBody', () => {
  const url = new URL('https://example.com/hook');
  const board = config([]);

  it('sends json the events themselves, with the board they are from', () => {
    expect(notifyBody(board, { format: 'json' }, url, [BLOCKED, REVIEW])).toEqual({
      board: { key: 'APP', name: 'Ledger <prod>' },
      events: [BLOCKED, REVIEW],
    });
  });

  it('sends Slack its text, escaped so nothing in it pings, links or unfurls', () => {
    const body = notifyBody(board, { format: 'slack' }, url, [BLOCKED, REVIEW]) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({ mrkdwn: true, unfurl_links: false, unfurl_media: false });
    const text = body.text as string;
    expect(text.split('\n')).toEqual([
      '*Ledger &lt;prod&gt; (APP)*',
      `• APP-1 agent:claude blocked: "Which bank does the *\u200brefund*\u200b go to? @here"`,
      '• APP-1 agent:claude completed: "Done"',
    ]);
  });

  it('sends Discord its content, with every mention turned off and no embeds', () => {
    const body = notifyBody(board, { format: 'discord' }, url, [BLOCKED]) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({ allowed_mentions: { parse: [] }, flags: 4 });
    expect((body.content as string).split('\n')[0]).toBe('**Ledger <prod\\> \\(APP\\)**');
    expect(body.content).toContain('\\*refund\\*');
  });

  it("sends Telegram plain text, to the chat its address names, with no link's preview", () => {
    const telegram = new URL('https://api.telegram.org/bot1:SECRET/sendMessage?chat_id=-100123');
    const body = notifyBody(board, { format: 'telegram' }, telegram, [BLOCKED]) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({ chat_id: '-100123', link_preview_options: { is_disabled: true } });
    expect(body.text).toContain('@\u200bhere');
    expect(JSON.stringify(body)).not.toContain('SECRET');
  });

  it('lists 20 events and says how many more, and keeps under Discord’s limit', () => {
    const many = Array.from({ length: 45 }, (_, index) =>
      event('created', { title: `T${index} ${'x'.repeat(60)}` }, `APP-${index + 1}`),
    );
    const body = notifyBody(board, { format: 'discord' }, url, many) as { content: string };
    const lines = body.content.split('\n');
    expect(lines.filter((line) => line.startsWith('• '))).toHaveLength(20);
    expect(lines.at(-1)).toBe('and 25 more');
    const huge = [event('commented', { text: 'y'.repeat(70) })];
    const long = notifyBody(
      makeConfig({ name: 'z'.repeat(3000) }),
      { format: 'discord' },
      url,
      huge,
    );
    expect((long as { content: string }).content.length).toBeLessThanOrEqual(2000);
  });

  it('says a test is one, in place of the events', () => {
    expect(notifyBody(board, { format: 'json' }, url, [], 'A test')).toEqual({
      board: { key: 'APP', name: 'Ledger <prod>' },
      events: [],
      test: true,
      text: 'A test',
    });
    expect(
      (notifyBody(board, { format: 'slack' }, url, [], 'A test') as { text: string }).text,
    ).toBe('*Ledger &lt;prod&gt; (APP)*\nA test');
  });
});

describe('webhookAddress', () => {
  it('reads env: when it is asked, and says which variable is missing', () => {
    expect(webhookAddress('env:HOOK', { HOOK: ' https://example.com/x ' })).toEqual({
      url: new URL('https://example.com/x'),
    });
    expect(webhookAddress('env:HOOK', {})).toEqual({
      problem: 'HOOK is not set in the environment',
    });
    expect(webhookAddress('env:HOOK', { HOOK: '' })).toEqual({
      problem: 'HOOK is not set in the environment',
    });
  });

  it('takes https, or http to this machine, and no address with a password in it', () => {
    expect('url' in webhookAddress('http://127.0.0.1:9/x', {})).toBe(true);
    for (const bad of ['http://example.com/x', 'https://me:pw@example.com/x', 'ftp://x', 'nope']) {
      expect(webhookAddress(bad, {}), bad).toEqual({
        problem:
          'the address must be https, or http to this machine, with no user name or password in it',
      });
    }
  });

  it('names a target by its place and host, never its secret path', () => {
    expect(targetName({ webhook: 'https://hooks.slack.com/services/T/B/SECRET' }, 1)).toBe(
      'notify target 2 (https://hooks.slack.com/…)',
    );
  });
});

describe('deliver', () => {
  it('posts JSON as clara, and follows no redirect', async () => {
    const elsewhere = await hook();
    const moved = await hook({ redirect: elsewhere.url });
    await deliver(new URL(elsewhere.url), { a: 1 });
    expect(elsewhere.posts).toHaveLength(1);
    expect(elsewhere.posts[0]?.headers['content-type']).toBe('application/json');
    expect(elsewhere.posts[0]?.headers['user-agent']).toMatch(/^clara\//);
    const error = await deliver(new URL(moved.url), { a: 2 }).catch((caught: unknown) => caught);
    expect(isClaraError(error) && error.code).toBe('WEBHOOK_ERROR');
    expect(elsewhere.posts).toHaveLength(1);
  });

  it('says the status a webhook refused with, and never its address', async () => {
    const refusing = await hook({ status: 404 });
    const error = await deliver(new URL(refusing.url), {}).catch((caught: unknown) => caught);
    expect(isClaraError(error) && error.message).toBe('It refused the message with 404.');
    expect(JSON.stringify(error)).not.toContain(refusing.secret);
  });

  it('gives up on a webhook that does not answer', async () => {
    const hanging = await hook({ hang: true });
    const started = Date.now();
    const error = await deliver(new URL(hanging.url), {}, { timeoutMs: 200 }).catch(
      (caught: unknown) => caught,
    );
    expect(isClaraError(error) && error.message).toBe('It did not answer within 0.2 s.');
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('says a webhook could not be reached, by the error’s kind alone', async () => {
    const gone = await hook();
    const url = new URL(gone.url);
    await gone.close();
    hooks.splice(hooks.indexOf(gone), 1);
    const error = await deliver(url, {}).catch((caught: unknown) => caught);
    expect(isClaraError(error) && error.message).toMatch(/^It could not be reached( \(\w+\))?\.$/);
  });
});

describe('notifier', () => {
  it('sends each target one message for a change, with only the events it waits for', async () => {
    const slack = await hook();
    const json = await hook();
    const board = config([
      { on: ['blocked', 'in_review'], webhook: slack.url, format: 'slack' },
      { on: ['created'], webhook: 'env:JSON_HOOK', format: 'json' },
      { on: ['released'], webhook: slack.url, format: 'slack' },
    ]);
    const { sending, said } = notifierFor(board, { env: { JSON_HOOK: json.url } });
    sending.committed({ events: [MADE, BLOCKED, REVIEW], config: board });
    await sending.settle();
    expect(said).toEqual([]);
    expect(slack.posts).toHaveLength(1);
    expect(texts(slack)[0]?.split('\n')).toHaveLength(3);
    expect(json.posts.map((post) => post.body)).toEqual([
      { board: { key: 'APP', name: 'Ledger <prod>' }, events: [MADE] },
    ]);
    sending.committed({ events: [MADE], config: board });
    await sending.settle();
    expect(slack.posts).toHaveLength(1);
    expect(json.posts).toHaveLength(2);
  });

  it('sends nothing to a webhook not trusted on this machine, and says how to trust it', async () => {
    const slack = await hook();
    const board = config([{ on: ['created'], webhook: slack.url, format: 'slack' }]);
    const { sending, said } = notifierFor(board, { trusted: false });
    sending.committed({ events: [MADE], config: board });
    sending.committed({ events: [MADE], config: board });
    await sending.settle();
    expect(slack.posts).toEqual([]);
    expect(said).toEqual([
      'notify target 1 (http://127.0.0.1:' +
        new URL(slack.url).port +
        "/…) was not sent: this board's webhooks are not trusted on this machine. Read them with `clara trust`, then trust them with `clara trust --yes`.",
    ]);
  });

  it('asks again when a trusted webhook’s address changes', async () => {
    const first = await hook();
    const second = await hook();
    const trusted = config([{ on: ['created'], webhook: first.url, format: 'json' }]);
    const changed = config([{ on: ['created'], webhook: second.url, format: 'json' }]);
    const { sending, said } = notifierFor(trusted);
    sending.committed({ events: [MADE], config: changed });
    await sending.settle();
    expect(second.posts).toEqual([]);
    expect(said[0]).toContain('not trusted on this machine');
  });

  it('reads env: as each message is sent, and says a missing one once', async () => {
    const board = config([{ on: ['created'], webhook: 'env:SLACK_HOOK', format: 'slack' }]);
    const env: Record<string, string> = {};
    const { sending, said } = notifierFor(board, { env });
    sending.committed({ events: [MADE], config: board });
    sending.committed({ events: [MADE], config: board });
    await sending.settle();
    expect(said).toEqual([
      'notify target 1 (the address in SLACK_HOOK) was not sent: SLACK_HOOK is not set in the environment.',
    ]);
    const slack = await hook();
    env.SLACK_HOOK = slack.url;
    sending.committed({ events: [MADE], config: board });
    await sending.settle();
    expect(slack.posts).toHaveLength(1);
  });

  it('never says the address of a webhook that fails, nor waits past its time', async () => {
    const hanging = await hook({ hang: true });
    const refusing = await hook({ status: 500 });
    const board = config([
      { on: ['created'], webhook: hanging.url, format: 'discord' },
      { on: ['created'], webhook: refusing.url, format: 'json' },
    ]);
    const { sending, said } = notifierFor(board, { timeoutMs: 150 });
    const started = Date.now();
    sending.committed({ events: [MADE], config: board });
    await sending.settle();
    expect(Date.now() - started).toBeLessThan(4000);
    expect(said).toHaveLength(2);
    // Each is said when it ends, so the one refused at once comes first.
    said.sort();
    expect(said[0]).toMatch(
      /^notify target 1 \(http:\/\/127\.0\.0\.1:\d+\/…\) was not sent: It did not answer within 0\.15 s\.$/,
    );
    expect(said[1]).toMatch(
      /^notify target 2 \(.*\) was not sent: It refused the message with 500\.$/,
    );
    for (const text of said) {
      expect(text).not.toContain(hanging.secret);
      expect(text).not.toContain('SECRET');
    }
  });

  it('starts sending without holding up the change, and is quiet with no webhooks', async () => {
    const hanging = await hook({ hang: true });
    const board = config([{ on: ['created'], webhook: hanging.url, format: 'json' }]);
    const { sending } = notifierFor(board, { timeoutMs: 300 });
    const started = Date.now();
    sending.committed({ events: [MADE], config: board });
    expect(Date.now() - started).toBeLessThan(100);
    await hanging.received(1);
    await sending.settle();
    const quiet = notifierFor(config([]));
    quiet.sending.committed({ events: [MADE], config: config([]) });
    await quiet.sending.settle();
    expect(quiet.said).toEqual([]);
  });
});
