/**
 * The board's webhooks (SPEC D14): after a change is committed, by a command, `clara serve` or
 * `clara mcp`, each `notify` target whose `on` covers one of its events is sent one message
 * about that change, in the shape its chat reads. The hosted board builds its own sessions and
 * sends nothing.
 *
 * A webhook carries what tickets say to an address the repository names, so a target sends
 * nothing until a person on this machine has trusted it with `clara trust` (D8). Sending never
 * holds up or fails the change: it starts once the change is saved, gives up after a few
 * seconds, and a problem is a warning. A warning names a webhook by its host, or by the
 * variable that holds it, never by its whole address, whose path is usually its secret.
 *
 * This is the one file of the CLI that reaches the network, and only the addresses a board's
 * `notify` names, or the environment variables it names hold (test/security/privacy.test.ts).
 */
import { notifyToTrust, trustStore } from '../library/conductor/trust.js';
import { fail, isClaraError } from '../library/errors.js';
import { eventsFor, unknownNotifyEvents, webhookLabel } from '../library/model/notify.js';
import type { Config, Event, NotifyTarget } from '../library/model/types.js';
import type { Committed } from '../library/ops/engine.js';
import { VERSION } from '../library/version.js';
import { safeAddress } from './github/api.js';
import { discordText, plainText, slackText } from './github/markdown.js';
import { eventText, plural } from './print.js';
import type { Context } from './run.js';

/** How long a webhook has to answer before Clara gives up on it. */
export const NOTIFY_MS = 5000;

/** Events listed in one message; a larger change ends with how many more there were. */
const LISTED = 20;

/** Discord refuses a message longer than this. */
const DISCORD_LIMIT = 2000;

/** Telegram refuses a message longer than this. */
const TELEGRAM_LIMIT = 4096;

type Env = Readonly<Record<string, string | undefined>>;

/** Where a target sends, once its `env:` is read, or why it cannot. */
export function webhookAddress(webhook: string, env: Env): { url: URL } | { problem: string } {
  let text = webhook;
  if (webhook.startsWith('env:')) {
    const name = webhook.slice(4);
    text = env[name]?.trim() ?? '';
    if (text === '') return { problem: `${name} is not set in the environment` };
  }
  const url = safeAddress(text);
  // Plain http would carry the message, and the address's secret, where anyone could read it.
  if (url === undefined) {
    return {
      problem:
        'the address must be https, or http to this machine, with no user name or password in it',
    };
  }
  return { url };
}

/** One event as a line of a message: "PAY-3 claude blocked: "Should a link work twice?"". */
function eventLine(event: Event): string {
  return `${event.ticket === undefined ? '' : `${event.ticket} `}${event.actor} ${eventText(event)}`;
}

/**
 * The text of a message in a chat's own markup: the board's name in bold, then a line per
 * event. Everything from the board is escaped for that chat, so a title can neither ping
 * anyone nor add a link (D15). `lead` replaces the events, for `clara notify test`.
 */
function messageText(
  config: Pick<Config, 'name' | 'key'>,
  format: Exclude<NotifyTarget['format'], 'json'>,
  events: readonly Event[],
  lead?: string,
): string {
  const clean = format === 'slack' ? slackText : format === 'discord' ? discordText : plainText;
  const bold = (text: string) =>
    format === 'slack' ? `*${text}*` : format === 'discord' ? `**${text}**` : text;
  const lines = [bold(clean(`${config.name} (${config.key})`))];
  if (lead !== undefined) lines.push(clean(lead));
  for (const event of events.slice(0, LISTED)) lines.push(`• ${clean(eventLine(event))}`);
  if (events.length > LISTED) lines.push(`and ${events.length - LISTED} more`);
  const text = lines.join('\n');
  const limit = format === 'discord' ? DISCORD_LIMIT : format === 'telegram' ? TELEGRAM_LIMIT : 0;
  return limit > 0 && text.length > limit ? `${text.slice(0, limit - 2)}\n…` : text;
}

/**
 * The body posted to a target: the events themselves as JSON, or a message in the shape Slack,
 * Discord or Telegram reads. `url` is the target's address, where Telegram's names the chat.
 */
export function notifyBody(
  config: Pick<Config, 'name' | 'key'>,
  target: Pick<NotifyTarget, 'format'>,
  url: URL,
  events: readonly Event[],
  lead?: string,
): unknown {
  const board = { key: config.key, name: config.name };
  if (target.format === 'json') {
    return { board, events, ...(lead === undefined ? {} : { test: true, text: lead }) };
  }
  const text = messageText(config, target.format, events, lead);
  // No link shows a preview: unfurling fetches it, and the page could be anyone's.
  if (target.format === 'slack') {
    return { text, mrkdwn: true, unfurl_links: false, unfurl_media: false };
  }
  // No mention in the text may ping anyone, whatever it looks like; flag 4 suppresses embeds.
  if (target.format === 'discord') {
    return { content: text, allowed_mentions: { parse: [] }, flags: 4 };
  }
  // Telegram's bot API takes the chat in the address Clara is given, as `chat_id`, and the
  // text as plain text, so nothing in it is read as markup.
  const chat = url.searchParams.get('chat_id');
  return {
    ...(chat === null ? {} : { chat_id: chat }),
    text,
    link_preview_options: { is_disabled: true },
  };
}

/** Posts one message, and throws WEBHOOK_ERROR, without the address, when it is not taken. */
export async function deliver(
  url: URL,
  body: unknown,
  options: { fetcher?: typeof fetch; timeoutMs?: number } = {},
): Promise<void> {
  const fetcher = options.fetcher ?? globalThis.fetch;
  const ms = options.timeoutMs ?? NOTIFY_MS;
  const hint = 'Check the address with `clara notify test`, then make a new webhook if it is gone.';
  let response: Response;
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': `clara/${VERSION}` },
      body: JSON.stringify(body),
      // A redirect would send the message on to an address nobody here chose.
      redirect: 'error',
      signal: AbortSignal.timeout(ms),
    });
  } catch (error) {
    // The error's own words can hold the address, which is secret: only its kind is said.
    const timedOut = (error as Error).name === 'TimeoutError';
    const code = ((error as Error).cause as { code?: unknown } | undefined)?.code;
    throw fail(
      'WEBHOOK_ERROR',
      timedOut
        ? `It did not answer within ${ms / 1000} s.`
        : `It could not be reached${typeof code === 'string' ? ` (${code})` : ''}.`,
      hint,
    );
  }
  await response.text().catch(() => '');
  if (!response.ok) {
    throw fail('WEBHOOK_ERROR', `It refused the message with ${response.status}.`, hint, {
      status: response.status,
    });
  }
}

/** What `clara` says of a target in a warning or a list: its place and where it goes. */
export function targetName(target: Pick<NotifyTarget, 'webhook'>, index: number): string {
  return `notify target ${index + 1} (${webhookLabel(target.webhook)})`;
}

export interface NotifierOptions {
  /** The repository the board is in, whose trust is asked. */
  root: string;
  /** `CLARA_HOME`, where trust is kept. */
  home: string;
  /** Where `env:` addresses are read, when a message is sent. */
  env: Env;
  /** Says a problem to the person, once each. */
  report(text: string): void;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}

export interface Notifier {
  /** Sends what a committed change asks for, without waiting for it. */
  committed(change: Committed): void;
  /** Resolves when every message started has been sent or given up on. */
  settle(): Promise<void>;
}

/** The webhooks of one board on this machine, for `Session.committed`. */
export function notifier(options: NotifierOptions): Notifier {
  const pending = new Set<Promise<void>>();
  // A server sends for hours: the same problem is said once, not on every change.
  const said = new Set<string>();
  const report = (text: string) => {
    if (said.has(text)) return;
    said.add(text);
    options.report(text);
  };
  return {
    committed({ events, config }) {
      if (config.notify.length === 0) return;
      const store = trustStore(options.home);
      const trust = notifyToTrust(config);
      config.notify.forEach((target, index) => {
        const matched = eventsFor(target.on, events);
        if (matched.length === 0) return;
        const name = targetName(target, index);
        if (!store.isTrusted(options.root, [trust[index] as (typeof trust)[number]])) {
          report(
            `${name} was not sent: this board's webhooks are not trusted on this machine. Read them with \`clara trust\`, then trust them with \`clara trust --yes\`.`,
          );
          return;
        }
        const address = webhookAddress(target.webhook, options.env);
        if ('problem' in address) {
          report(`${name} was not sent: ${address.problem}.`);
          return;
        }
        const sending = deliver(address.url, notifyBody(config, target, address.url, matched), {
          ...(options.fetcher === undefined ? {} : { fetcher: options.fetcher }),
          ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
        }).catch((error: unknown) => {
          report(
            `${name} was not sent: ${isClaraError(error) ? error.message : 'something went wrong.'}`,
          );
        });
        pending.add(sending);
        void sending.finally(() => pending.delete(sending));
      });
    },
    async settle() {
      while (pending.size > 0) await Promise.all([...pending]);
    },
  };
}

// ------------------------------------------------------------------------------------------
// clara notify test
// ------------------------------------------------------------------------------------------

/**
 * `clara notify test`: sends each target, or the one `--target` names, a message saying it is
 * a test, so a person sees it arrive before a real event needs it. It asks for trust as
 * `clara verify` does, and says for each target whether the message was taken.
 */
export async function notifyTest(
  context: Context,
  input: Record<string, unknown>,
): Promise<number> {
  // Loaded here: trust reads the agents' adapters, which nothing else in this file needs.
  const { boardCommands, ensureTrusted } = await import('./gates.js');
  const p = context.printer.paint;
  const board = await boardCommands(context);
  const { config } = board;
  const all = notifyToTrust(config);
  if (all.length === 0) {
    if (context.globals.json) context.json({ sent: [] });
    else if (!context.globals.quiet) {
      context.out([
        'This board has no webhooks, so there is nothing to test.',
        p.dim('Add one in .clara/config.json, under "notify" (docs/NOTIFICATIONS.md).'),
      ]);
    }
    return 0;
  }
  const chosen = input.target;
  if (
    chosen !== undefined &&
    (!Number.isInteger(chosen) || (chosen as number) < 1 || (chosen as number) > all.length)
  ) {
    throw fail(
      'INVALID_INPUT',
      `--target is the number of a webhook in "notify", from 1 to ${all.length}.`,
      'Leave it out to test every one.',
    );
  }
  const indexes = chosen === undefined ? all.map((_, index) => index) : [(chosen as number) - 1];
  for (const unknown of unknownNotifyEvents(config)) {
    if (!indexes.includes(unknown.target - 1)) continue;
    context.warn(
      `notify target ${unknown.target} waits for "${unknown.name}", which is no event, so it is never sent${
        unknown.meant === undefined ? '' : `; did you mean "${unknown.meant}"?`
      }.`,
    );
  }
  await ensureTrusted(
    context,
    indexes.map((index) => all[index] as (typeof all)[number]),
    [...board.commands, ...board.files, ...all],
  );

  const results: { target: number; to: string; sent: boolean; problem?: string }[] = [];
  for (const index of indexes) {
    const target = config.notify[index] as NotifyTarget;
    const to = webhookLabel(target.webhook);
    const lead = `A test from Clara: this webhook is sent ${target.on.join(', ')}.`;
    const address = webhookAddress(target.webhook, context.io.env);
    if ('problem' in address) {
      results.push({ target: index + 1, to, sent: false, problem: `${address.problem}.` });
      continue;
    }
    try {
      await deliver(address.url, notifyBody(config, target, address.url, [], lead));
      results.push({ target: index + 1, to, sent: true });
    } catch (error) {
      if (!isClaraError(error)) throw error;
      results.push({ target: index + 1, to, sent: false, problem: error.message });
    }
  }

  const failed = results.filter((result) => !result.sent).length;
  if (context.globals.json) context.json({ sent: results });
  else if (!context.globals.quiet || failed > 0) {
    context.out([
      ...results.map(
        (result) =>
          `  ${result.target}  ${result.to}  ${result.sent ? p.green('sent') : p.red(`not sent: ${result.problem}`)}`,
      ),
      '',
      failed === 0
        ? `Sent a test message to ${plural(results.length, 'webhook')}.`
        : `${plural(failed, 'webhook')} did not take the test message.`,
    ]);
  }
  return failed === 0 ? 0 : 1;
}
