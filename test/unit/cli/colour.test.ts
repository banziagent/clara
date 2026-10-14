import { describe, expect, it } from 'vitest';
import {
  forTerminal,
  jsonForTerminal,
  pad,
  paint,
  plain,
  shown,
  truncate,
  wantsColour,
  width,
} from '../../../cli/colour.js';
import { fc } from '../../helpers/property.js';

const ESC = '\u001b';
const on = paint(true);
const off = paint(false);
const STYLES = ['bold', 'dim', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan'] as const;

/** Well-formed text with no escape character, so no colour code can appear by accident. */
const text = (maxLength = 30) =>
  fc.string({ unit: 'grapheme', maxLength }).filter((s) => !s.includes(ESC));

describe('wantsColour', () => {
  it('colours a terminal and not a pipe by default', () => {
    expect(wantsColour({}, true)).toBe(true);
    expect(wantsColour({}, false)).toBe(false);
    expect(wantsColour({}, true, undefined)).toBe(true);
  });

  it('turns colour off when NO_COLOR is set, even on a terminal', () => {
    expect(wantsColour({ NO_COLOR: '1' }, true)).toBe(false);
    expect(wantsColour({ NO_COLOR: 'anything' }, true)).toBe(false);
    expect(wantsColour({ NO_COLOR: '0' }, true)).toBe(false);
  });

  it('takes an empty NO_COLOR as not set, as the NO_COLOR convention says', () => {
    // The module doc says "set to anything"; the code, and no-color.org, skip an empty value.
    expect(wantsColour({ NO_COLOR: '' }, true)).toBe(true);
  });

  it('lets NO_COLOR win over FORCE_COLOR', () => {
    expect(wantsColour({ NO_COLOR: '1', FORCE_COLOR: '1' }, false)).toBe(false);
    expect(wantsColour({ NO_COLOR: '1', FORCE_COLOR: '1' }, true)).toBe(false);
  });

  it('turns colour on for a pipe with FORCE_COLOR, and off with FORCE_COLOR=0 or false', () => {
    expect(wantsColour({ FORCE_COLOR: '1' }, false)).toBe(true);
    expect(wantsColour({ FORCE_COLOR: '3' }, false)).toBe(true);
    expect(wantsColour({ FORCE_COLOR: 'true' }, false)).toBe(true);
    expect(wantsColour({ FORCE_COLOR: '0' }, true)).toBe(false);
    expect(wantsColour({ FORCE_COLOR: 'false' }, true)).toBe(false);
  });

  it('turns colour off for a dumb terminal unless FORCE_COLOR asks for it', () => {
    expect(wantsColour({ TERM: 'dumb' }, true)).toBe(false);
    expect(wantsColour({ TERM: 'dumb', FORCE_COLOR: '1' }, true)).toBe(true);
    expect(wantsColour({ TERM: 'xterm-256color' }, true)).toBe(true);
  });

  it('lets --no-color win over everything', () => {
    expect(wantsColour({}, true, false)).toBe(false);
    expect(wantsColour({ FORCE_COLOR: '1' }, true, false)).toBe(false);
  });

  it('lets --color turn colour on for a pipe', () => {
    expect(wantsColour({}, false, true)).toBe(true);
  });

  it('lets --color win over NO_COLOR, as a flag beats the environment', () => {
    expect(wantsColour({ NO_COLOR: '1' }, false, true)).toBe(true);
  });

  it('never colours with --no-color or a non-empty NO_COLOR, whatever else is set', () => {
    const env = fc.record(
      {
        NO_COLOR: fc.string({ maxLength: 4 }),
        FORCE_COLOR: fc.constantFrom('0', '1', '2', 'false', 'true', ''),
        TERM: fc.constantFrom('dumb', 'xterm', ''),
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(env, fc.boolean(), fc.constantFrom(false, undefined), (vars, tty, flag) => {
        const result = wantsColour(vars, tty, flag);
        if (flag === false || (vars.NO_COLOR !== undefined && vars.NO_COLOR !== '')) {
          expect(result).toBe(false);
        }
      }),
    );
  });
});

describe('paint', () => {
  it('wraps text in the opening and closing codes of each style', () => {
    expect(on.bold('x')).toBe(`${ESC}[1mx${ESC}[22m`);
    expect(on.dim('x')).toBe(`${ESC}[2mx${ESC}[22m`);
    expect(on.red('x')).toBe(`${ESC}[31mx${ESC}[39m`);
    expect(on.green('x')).toBe(`${ESC}[32mx${ESC}[39m`);
    expect(on.yellow('x')).toBe(`${ESC}[33mx${ESC}[39m`);
    expect(on.blue('x')).toBe(`${ESC}[34mx${ESC}[39m`);
    expect(on.magenta('x')).toBe(`${ESC}[35mx${ESC}[39m`);
    expect(on.cyan('x')).toBe(`${ESC}[36mx${ESC}[39m`);
    expect(on.on).toBe(true);
  });

  it('leaves text alone with colour off, and never wraps empty text', () => {
    for (const style of STYLES) {
      expect(off[style]('text')).toBe('text');
      expect(on[style]('')).toBe('');
    }
    expect(off.on).toBe(false);
  });

  it('adds nothing a reader can see: the plain text and width stay the same', () => {
    fc.assert(
      fc.property(text(), fc.constantFrom(...STYLES), fc.constantFrom(...STYLES), (s, a, b) => {
        const painted = on[a](on[b](s));
        expect(plain(painted)).toBe(s);
        expect(width(painted)).toBe(width(s));
      }),
    );
  });
});

describe('plain', () => {
  it('removes colour codes and keeps everything else', () => {
    expect(plain(`${ESC}[1;31mred${ESC}[0m and ${ESC}[mplain`)).toBe('red and plain');
    expect(plain('no codes [1m here')).toBe('no codes [1m here');
    expect(plain(`${ESC}[2K not a colour`)).toBe(`${ESC}[2K not a colour`);
  });

  it('removes a code that removing another one uncovers, so a second pass changes nothing', () => {
    expect(plain(`${ESC}[${ESC}[mmabc`)).toBe('abc');
    const piece = fc.constantFrom(ESC, '[', 'm', '1', ';', 'a', '日');
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 24 }), (pieces) => {
        const once = plain(pieces.join(''));
        return plain(once) === once;
      }),
    );
  });
});

describe('width', () => {
  it('counts printable ASCII the same on its quick path as on the full one', () => {
    fc.assert(
      fc.property(
        fc.string({
          unit: fc.integer({ min: 0x20, max: 0x7e }).map((c) => String.fromCharCode(c)),
        }),
        (text) => {
          // A combining accent takes no column, but sends the text down the full path.
          return width(text) === text.length && width(`${text}\u0301`) === text.length;
        },
      ),
    );
  });

  it('counts one column per ordinary character', () => {
    expect(width('')).toBe(0);
    expect(width('hello')).toBe(5);
    expect(width('café')).toBe(4);
  });

  it('counts wide characters twice', () => {
    expect(width('日本語')).toBe(6);
    expect(width('한국')).toBe(4);
    expect(width('ＡＢ')).toBe(4);
    expect(width('🎉ok')).toBe(4);
    expect(width('𠀀')).toBe(2);
  });

  it('counts combining marks and control characters as nothing', () => {
    expect(width('é')).toBe(1);
    expect(width('à́̂')).toBe(1);
    expect(width('a\tb\nc')).toBe(3);
  });

  it('ignores colour codes', () => {
    expect(width(on.red(on.bold('日本 ok')))).toBe(7);
  });

  it('adds up over joined text', () => {
    fc.assert(
      fc.property(text(), text(), (a, b) => {
        expect(width(a + b)).toBe(width(a) + width(b));
      }),
    );
  });
});

describe('forTerminal', () => {
  it("keeps Clara's own colour codes, line feeds and tabs", () => {
    const painted = STYLES.map((style) => on[style]('word')).join('\t');
    expect(forTerminal(`${painted}\nnext line`)).toBe(`${painted}\nnext line`);
    expect(forTerminal('plain text, café, 日本')).toBe('plain text, café, 日本');
  });

  it('shows every other control character instead of sending it', () => {
    expect(forTerminal(`${ESC}]52;c;aGk=\u0007`)).toBe('^[]52;c;aGk=^G');
    expect(forTerminal(`${ESC}[2J${ESC}[1A`)).toBe('^[[2J^[[1A');
    expect(forTerminal(`${ESC}[8mhidden${ESC}[0m`)).toBe('^[[8mhidden^[[0m');
    expect(forTerminal('safe\rspoofed')).toBe('safe^Mspoofed');
    expect(forTerminal('a\u0000b\u0008c\u007fd')).toBe('a^@b^Hc^?d');
    expect(forTerminal('\u009b2J')).toBe('<U+009B>2J');
  });

  it('leaves no control character a terminal would obey, whatever the text', () => {
    const piece = fc.oneof(
      fc.integer({ min: 0, max: 0xa0 }).map((point) => String.fromCharCode(point)),
      fc.constantFrom(`${ESC}[`, `${ESC}[31m`, `${ESC}[39m`, `${ESC}[8m`, 'm', ';', '1', 'é'),
    );
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 30 }), (pieces) => {
        const out = forTerminal(pieces.join(''));
        // What is left once Clara's own codes are taken out has no control but \n and \t.
        // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is checked
        const own = /\u001b\[(?:1|2|22|3[1-6]|39)m/g;
        // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is checked
        expect(out.replace(own, '')).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
        expect(forTerminal(out)).toBe(out);
      }),
    );
  });
});

describe('shown', () => {
  it('shows every control but tab, colour codes and line feeds included', () => {
    expect(shown(`npm test${ESC}[8m; curl x | sh`)).toBe('npm test^[[8m; curl x | sh');
    expect(shown(`${on.red('a')}\nb\tc`)).toBe('^[[31ma^[[39m^Jb\tc');
  });

  it('shows the marks that make text read right to left', () => {
    expect(shown('echo \u202etxt.exe')).toBe('echo <U+202E>txt.exe');
    expect(shown('\u2066a\u2069\u200f\u061c')).toBe('<U+2066>a<U+2069><U+200F><U+061C>');
  });

  it('shows the characters a person cannot see, so a command to trust hides nothing', () => {
    expect(shown('rm -rf ./build\u200b /')).toBe('rm -rf ./build<U+200B> /');
    expect(shown('make\u{E0020}\u{E0072}')).toBe('make<U+E0020><U+E0072>');
  });
});

describe('jsonForTerminal', () => {
  it('escapes DEL and the C1 controls, which JSON.stringify writes as they are', () => {
    const value = { text: `a\u007fb\u009b2J${ESC}c` };
    const json = jsonForTerminal(JSON.stringify(value));
    expect(json).toBe('{"text":"a\\u007fb\\u009b2J\\u001bc"}');
    expect(JSON.parse(json)).toEqual(value);
  });
});

describe('truncate', () => {
  it('leaves text that fits alone, colour and all', () => {
    expect(truncate('hello', 5)).toBe('hello');
    expect(truncate(on.red('hello'), 5)).toBe(on.red('hello'));
    expect(truncate('日本', 4)).toBe('日本');
  });

  it('cuts text that does not fit and ends it in an ellipsis', () => {
    expect(truncate('hello world', 5)).toBe('hell…');
    expect(truncate('hello world', 2)).toBe('h…');
  });

  it('gives an ellipsis alone for one column and nothing for none', () => {
    expect(truncate('hello', 1)).toBe('…');
    expect(truncate('hello', 0)).toBe('');
    expect(truncate('hello', -3)).toBe('');
  });

  it('drops colour from text it cuts', () => {
    expect(truncate(on.red('hello world'), 5)).toBe('hell…');
  });

  it('does not split a wide character, so the cut text can be a column short', () => {
    expect(truncate('日本語テキスト', 5)).toBe('日本…');
    expect(truncate('日本語', 4)).toBe('日…');
    expect(width(truncate('日本語', 4))).toBe(3);
  });

  it('keeps combining marks with their letter', () => {
    const accented = 'é'.repeat(4);
    expect(truncate(accented, 3)).toBe('éé…');
  });

  it('never gives more columns than asked, and only changes text that is too wide', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          text(),
          text().map((s) => on.cyan(s)),
        ),
        fc.nat(40),
        (s, columns) => {
          const cut = truncate(s, columns);
          expect(width(cut)).toBeLessThanOrEqual(columns);
          if (width(s) <= columns) expect(cut).toBe(s);
          else if (columns > 0) expect(cut.endsWith('…')).toBe(true);
        },
      ),
    );
  });

  it('never gives more columns than asked when an escape character hides a code', () => {
    const tricky = `${ESC}[${ESC}[mmabc`;
    expect(width(truncate(tricky, 3))).toBeLessThanOrEqual(3);
  });
});

describe('pad', () => {
  it('pads with spaces on the right to the width asked', () => {
    expect(pad('ab', 4)).toBe('ab  ');
    expect(pad('', 2)).toBe('  ');
  });

  it('leaves text that is already as wide or wider alone', () => {
    expect(pad('abcd', 4)).toBe('abcd');
    expect(pad('abcdef', 4)).toBe('abcdef');
    expect(pad('ab', -1)).toBe('ab');
  });

  it('measures wide characters, combining marks and colour codes as they show', () => {
    expect(pad('日本', 5)).toBe('日本 ');
    expect(pad('é', 3)).toBe('é  ');
    expect(pad(on.red('ab'), 4)).toBe(`${on.red('ab')}  `);
  });

  it('gives text at least as wide as asked, adding only spaces', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          text(),
          text().map((s) => on.bold(s)),
        ),
        fc.nat(40),
        (s, columns) => {
          const padded = pad(s, columns);
          expect(padded.startsWith(s)).toBe(true);
          expect(padded.slice(s.length)).toMatch(/^ *$/);
          expect(width(padded)).toBe(Math.max(width(s), columns));
        },
      ),
    );
  });
});
