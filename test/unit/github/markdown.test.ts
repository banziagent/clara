/**
 * Board text where the Action puts it (D-133, D15): a pull request comment, a step summary, a
 * workflow command and a chat message. Ticket titles are written by agents and strangers, so
 * none of them may start markup, notify anyone, close an issue or end a line.
 */
import { describe, expect, it } from 'vitest';
import {
  commandData,
  commandProperty,
  discordText,
  markdownCode,
  markdownText,
  slackText,
} from '../../../cli/github/markdown.js';
import { fc } from '../../helpers/property.js';

const ZWSP = '\u200b';

/** Removes what the escaping added, giving back the text as a reader sees it. */
function shown(markdown: string): string {
  return markdown
    .replace(/\\(.)/gu, '$1')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .replaceAll(ZWSP, '');
}

/** Text with the characters that cause trouble well represented. */
const hostile = fc
  .array(
    fc.oneof(
      fc.constantFrom(
        '@',
        '#',
        '*',
        '_',
        '`',
        '[',
        ']',
        '(',
        ')',
        '<',
        '>',
        '&',
        '|',
        '\\',
        '!',
        '~',
        ':',
        '\n',
        '\r',
        '\u2028',
        '\u0000',
        '\u001b',
        'fixes ',
        'closes ',
        ' ',
        '12',
        'octocat',
        'https://',
      ),
      fc.string({ maxLength: 4 }),
    ),
    { maxLength: 24 },
  )
  .map((parts) => parts.join(''));

describe('markdownText', () => {
  it('escapes markup, so a title shows as written', () => {
    expect(markdownText('Fix *bold* claims in [docs](https://x.example)')).toBe(
      'Fix \\*bold\\* claims in \\[docs\\]\\(https\\://x\\.example\\)',
    );
    expect(markdownText('<img src=x onerror=alert(1)>')).toBe(
      '&lt;img src=x onerror=alert\\(1\\)&gt;',
    );
    expect(markdownText('a | b')).toBe('a \\| b');
  });

  it('notifies nobody and closes nothing', () => {
    expect(markdownText('Ask @octocat')).toBe(`Ask @${ZWSP}octocat`);
    expect(markdownText('fixes #12')).toBe(`fixes${ZWSP} \\#12`);
    expect(markdownText('Closes: octo/app#3')).toBe(`Closes${ZWSP}\\: octo/app\\#3`);
    // An email address is not a mention, and is left alone.
    expect(markdownText('mail ada@example.com')).toBe('mail ada@example\\.com');
  });

  it('keeps everything on one line, with no character that does not print', () => {
    expect(markdownText('one\ntwo\r\nthree\u2028four\u0000\u001b')).toBe('one two three four');
  });

  it('never leaves markup, a line break, a mention or a closing keyword, and loses no text', () => {
    fc.assert(
      fc.property(hostile, (text) => {
        const out = markdownText(text);
        expect(out).not.toMatch(/[\r\n\u2028\u2029\u0085\v\f]/u);
        expect(out).not.toMatch(/[<>]/u);
        // Every markup character is escaped by a backslash that is not itself escaped.
        expect(out.replace(/\\[\\`*_{}[\]()#+\-.!|~:]/gu, '')).not.toMatch(/[\\`*_[\]()#|~!]/u);
        // A mention needs an @ right before a letter or digit.
        expect(out).not.toMatch(/(?<![\w.+-])@[A-Za-z0-9]/u);
        expect(shown(out).replace(/\s/gu, '')).toBe(
          // biome-ignore lint/suspicious/noControlCharactersInRegex: the test removes them as the code does.
          text.replace(/[\u0000-\u0008\u000e-\u001f\u007f]/gu, '').replace(/\s/gu, ''),
        );
      }),
    );
  });
});

describe('markdownCode', () => {
  it('is code that cannot be ended early, and does not split a table cell', () => {
    expect(markdownCode('tickets/APP-3.md')).toBe('`tickets/APP-3.md`');
    expect(markdownCode('a`b|c\nd')).toBe("`a'b\\|c d`");
    fc.assert(
      fc.property(hostile, (text) => {
        const out = markdownCode(text);
        expect(out.slice(1, -1)).not.toContain('`');
        expect(out.slice(1, -1).replace(/\\\|/gu, '')).not.toContain('|');
        expect(out).not.toMatch(/[\r\n]/u);
      }),
    );
  });
});

describe('slackText', () => {
  it('starts no link or mention, and keeps emphasis marks as written', () => {
    expect(slackText('<!channel> deploy *now* & <https://x.example|here>')).toBe(
      `&lt;!channel&gt; deploy *${ZWSP}now*${ZWSP} &amp; &lt;https://x.example|here&gt;`,
    );
    fc.assert(
      fc.property(hostile, (text) => {
        const out = slackText(text);
        expect(out).not.toMatch(/[<>\n\r]/u);
        expect(out.replace(/&(?:amp|lt|gt);/gu, '')).not.toContain('&');
        expect(out).not.toMatch(/[*_~`](?!\u200b)/u);
      }),
    );
  });
});

describe('discordText', () => {
  it('escapes the markup and keeps to one line', () => {
    expect(discordText('# Heading\n> quote ||spoiler|| [x](y)')).toBe(
      '\\# Heading \\> quote \\|\\|spoiler\\|\\| \\[x\\]\\(y\\)',
    );
    fc.assert(
      fc.property(hostile, (text) => {
        const out = discordText(text);
        expect(out).not.toMatch(/[\r\n]/u);
        expect(out.replace(/\\[\\`*_~|>#[\]()-]/gu, '')).not.toMatch(/[\\`*_~|>#[\]()]/u);
      }),
    );
  });
});

describe('workflow commands', () => {
  it('cannot end a command early or start another', () => {
    expect(commandData('50% done\n::error::forged')).toBe('50%25 done%0A::error::forged');
    expect(commandProperty('a:b,c\r')).toBe('a%3Ab%2Cc%0D');
    fc.assert(
      fc.property(hostile, (text) => {
        expect(commandData(text)).not.toMatch(/[\r\n]/u);
        expect(commandProperty(text)).not.toMatch(/[\r\n:,]/u);
        // Read back as the runner does, the message is what was given.
        const back = commandData(text)
          .replaceAll('%0A', '\n')
          .replaceAll('%0D', '\r')
          .replaceAll('%25', '%');
        expect(back).toBe(text);
      }),
    );
  });
});
