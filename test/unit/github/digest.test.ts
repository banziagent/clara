/**
 * The digest as each chat reads it (D12, D-133): which chat an address belongs to, the text
 * with the board's words escaped for it, and the message's shape. A title is written by anyone
 * who can open a ticket, so it must never ping a channel, add a link or start markup.
 */
import { describe, expect, it } from 'vitest';
import { type Digest, digestBody, digestText, targetOf } from '../../../cli/github/digest.js';

const ZWSP = '​';

function digest(overrides: Partial<Digest> = {}): Digest {
  return {
    kind: 'standup',
    title: 'Ledger: standup for the last 24h',
    lead: [],
    sections: [
      {
        heading: 'Blocked',
        count: 1,
        items: [
          {
            id: 'APP-2',
            title: 'Expire sign-in links',
            who: 'ada-lovelace',
            note: 'Keep links for 15 minutes or an hour?',
          },
        ],
      },
      { heading: 'Done', count: 1, items: [{ id: 'APP-1', title: 'Send sign-in links' }] },
    ],
    empty: 'Nothing moved in the last 24h, and nothing is in progress.',
    ...overrides,
  };
}

describe('targetOf', () => {
  it("knows Slack's and Discord's webhooks by their host, and nothing else", () => {
    expect(targetOf(new URL('https://hooks.slack.com/services/T0/B0/x'))).toBe('slack');
    expect(targetOf(new URL('https://discord.com/api/webhooks/1/x'))).toBe('discord');
    expect(targetOf(new URL('https://discordapp.com/api/webhooks/1/x'))).toBe('discord');
    expect(targetOf(new URL('https://canary.discord.com/api/webhooks/1/x'))).toBe('discord');
    expect(targetOf(new URL('https://discord.com/channels/1'))).toBe('plain');
    expect(targetOf(new URL('https://hooks.slack.com.example.org/services/x'))).toBe('plain');
    expect(targetOf(new URL('https://example.org/discord.com/api/webhooks/1'))).toBe('plain');
    expect(targetOf(new URL('https://chat.example.org/hooks/clara'))).toBe('plain');
  });
});

describe('digestText', () => {
  it('writes each chat its own bold, with who and the question beside a ticket', () => {
    expect(digestText(digest(), 'slack')).toBe(
      [
        '*Ledger: standup for the last 24h*',
        '',
        '*Blocked (1)*',
        `• APP-2 Expire sign-in links (ada-lovelace; Keep links for 15 minutes or an hour?)`,
        '',
        '*Done (1)*',
        '• APP-1 Send sign-in links',
      ].join('\n'),
    );
    expect(digestText(digest(), 'discord').split('\n')[0]).toBe(
      '**Ledger: standup for the last 24h**',
    );
    expect(digestText(digest(), 'plain').split('\n')[0]).toBe('Ledger: standup for the last 24h');
  });

  it('keeps a Slack title from pinging a channel, linking or starting markup', () => {
    const text = digestText(
      digest({
        sections: [
          {
            heading: 'Done',
            count: 1,
            items: [{ id: 'APP-9', title: '<!channel> see <https://evil.example|here> *now*' }],
          },
        ],
      }),
      'slack',
    );
    const line = text.split('\n').at(-1) as string;
    expect(line).toBe(
      `• APP-9 &lt;!channel&gt; see &lt;https://evil.example|here&gt; *${ZWSP}now*${ZWSP}`,
    );
    expect(line).not.toContain('<');
  });

  it('keeps a title from pinging anyone in a chat Clara does not know', () => {
    const text = digestText(
      digest({
        sections: [
          {
            heading: 'Done',
            count: 1,
            items: [{ id: 'APP-9', title: '@channel @all <!here> <users/all> ada@example.com' }],
          },
        ],
      }),
      'plain',
    );
    expect(text.split('\n').at(-1)).toBe(
      `• APP-9 @${ZWSP}channel @${ZWSP}all <${ZWSP}!here> <${ZWSP}users/all> ada@${ZWSP}example.com`,
    );
    expect(text).not.toMatch(/[@<][^\u200b]/u);
  });

  it("escapes Discord's markup, and keeps every title on one line", () => {
    const text = digestText(
      digest({
        sections: [
          {
            heading: 'Done',
            count: 1,
            items: [{ id: 'APP-9', title: '[click](https://evil.example)\n# Heading' }],
          },
        ],
      }),
      'discord',
    );
    expect(text.split('\n').at(-1)).toBe(
      '• APP\\-9 \\[click\\]\\(https://evil.example\\) \\# Heading',
    );
  });

  it('lists ten tickets in a section and says how many more there are', () => {
    const items = Array.from({ length: 10 }, (_, n) => ({ id: `APP-${n + 1}`, title: 'Work' }));
    const text = digestText(
      digest({ sections: [{ heading: 'In progress', count: 14, items }] }),
      'plain',
    );
    expect(text.split('\n').filter((line) => line.startsWith('• '))).toHaveLength(10);
    expect(text.split('\n').at(-1)).toBe('and 4 more');
    expect(text).toContain('In progress (14)');
  });

  it('says so when there is nothing to report', () => {
    expect(digestText(digest({ sections: [] }), 'plain')).toBe(
      [
        'Ledger: standup for the last 24h',
        '',
        'Nothing moved in the last 24h, and nothing is in progress.',
      ].join('\n'),
    );
  });

  it('keeps a Discord message within the 2000 characters Discord takes', () => {
    const items = Array.from({ length: 10 }, (_, n) => ({
      id: `APP-${n + 1}`,
      title: 'A very long title '.repeat(20),
    }));
    const text = digestText(
      digest({
        sections: [
          { heading: 'Done', count: 10, items },
          { heading: 'In progress', count: 10, items },
        ],
      }),
      'discord',
    );
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text.endsWith('\n…')).toBe(true);
  });
});

describe('digestBody', () => {
  it("is Slack's shape, with no link previews", () => {
    expect(digestBody(digest(), 'slack')).toEqual({
      text: digestText(digest(), 'slack'),
      mrkdwn: true,
      unfurl_links: false,
      unfurl_media: false,
    });
  });

  it("is Discord's shape, with no mention allowed and no embeds", () => {
    expect(digestBody(digest(), 'discord')).toEqual({
      content: digestText(digest(), 'discord'),
      allowed_mentions: { parse: [] },
      flags: 4,
    });
  });

  it('is plain text and the report as JSON for any other webhook', () => {
    expect(digestBody(digest(), 'plain')).toEqual({
      text: digestText(digest(), 'plain'),
      clara: digest(),
    });
  });
});
