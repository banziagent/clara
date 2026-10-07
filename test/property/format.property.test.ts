/**
 * Properties of the file format. The format is a contract: whatever Clara writes, any YAML
 * reader must read back the same, and Clara's own fast reader must never disagree with the
 * full one.
 */

import { describe, expect, it } from 'vitest';
import { parse as parseWithLibrary } from 'yaml';
import {
  addCriteria,
  getSection,
  parseCriteria,
  setCriteria,
  setSection,
} from '../../library/format/body.js';
import { parseLog, serializeEvent } from '../../library/format/events.js';
import { splitDocument } from '../../library/format/frontmatter.js';
import { parseTicket, serializeTicket } from '../../library/format/ticket.js';
import {
  fastParseYamlMap,
  isPlainSafe,
  parseYamlMap,
  writeScalar,
  writeYamlMap,
} from '../../library/format/yaml.js';
import type { Event } from '../../library/model/types.js';
import {
  anyText,
  body,
  safeKey,
  singleLine,
  ticket,
  timestamp,
  yamlValue,
} from '../helpers/arbitraries.js';
import { fc } from '../helpers/property.js';

const chars = (text: string) => fc.constantFrom(...text);

describe('scalars', () => {
  it('any text survives being written and read by a YAML reader', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        expect(parseWithLibrary(`key: ${writeScalar(text)}\n`)).toEqual({ key: text });
        expect(parseWithLibrary(`key: [first, ${writeScalar(text, true)}, last]\n`)).toEqual({
          key: ['first', text, 'last'],
        });
      }),
    );
  });

  it('text judged safe without quotes really is', () => {
    const plainish = fc.string({
      unit: chars("abZ09é_ ./@+:()'!?=~*%$^&;<>,-"),
      minLength: 1,
      maxLength: 16,
    });
    fc.assert(
      fc.property(plainish, (text) => {
        fc.pre(isPlainSafe(text));
        expect(parseWithLibrary(`key: ${text}\n`)).toEqual({ key: text });
        expect(parseWithLibrary(`outer:\n  key: ${text}\n`)).toEqual({ outer: { key: text } });
        if (isPlainSafe(text, true)) {
          expect(parseWithLibrary(`key: [${text}, ${text}]\n`)).toEqual({ key: [text, text] });
        }
      }),
      { numRuns: 1000 },
    );
  });
});

describe('front matter', () => {
  const entries = fc.uniqueArray(fc.tuple(safeKey, yamlValue), {
    maxLength: 6,
    selector: ([key]) => key,
  });

  it('whatever the writer writes, a YAML reader and Clara read back the same', () => {
    fc.assert(
      fc.property(entries, (pairs) => {
        const text = writeYamlMap(pairs);
        const expected = Object.fromEntries(pairs);
        expect(parseWithLibrary(text) ?? {}).toEqual(expected);
        expect(parseYamlMap(text)).toEqual(expected);
      }),
      { numRuns: 500 },
    );
  });

  it('the fast reader never disagrees with the full one', () => {
    const value = fc.oneof(
      fc.string({ unit: chars('ab Z019.,:;#-_+~!?*&%@<>=|/()[]{}$^\'"\\é'), maxLength: 14 }),
      fc.constantFrom('null', 'true', 'false', '[]', '[a, b]', '["a, b", 3]', '"q"', '0.50', '-7'),
      anyText.map((text) => writeScalar(text)),
      fc.array(anyText, { maxLength: 3 }).map((items) => writeYamlMap([['k', items]]).slice(3, -1)),
    );
    const key = fc.constantFrom('id', 'title', 'labels', 'links', 'x-y', '_k', 'yes', 'a b', '');
    const line = fc.oneof(
      fc.tuple(key, value).map(([name, text]) => `${name}: ${text}`),
      fc.tuple(key, value).map(([name, text]) => `  ${name}: ${text}`),
      key.map((name) => `${name}:`),
      value,
    );
    const document = fc.array(line, { maxLength: 6 }).map((lines) => lines.join('\n'));
    let accepted = 0;
    fc.assert(
      fc.property(document, fc.boolean(), (lines, newline) => {
        const text = newline ? `${lines}\n` : lines;
        const fast = fastParseYamlMap(text);
        if (fast === undefined) return;
        accepted += 1;
        expect(parseWithLibrary(text) ?? {}).toEqual(fast);
      }),
      { numRuns: 4000 },
    );
    // The generator must reach the code under test, or the property proves nothing.
    expect(accepted).toBeGreaterThan(400);
  });
});

describe('tickets', () => {
  it('writing a ticket and reading it back returns the same ticket', () => {
    fc.assert(
      fc.property(ticket, (original) => {
        const text = serializeTicket(original);
        const read = parseTicket(text);
        expect(read).toEqual(original);
        expect(serializeTicket(read)).toBe(text);
      }),
      { numRuns: 500 },
    );
  });

  it('a ticket Clara wrote is read without the full YAML parser', () => {
    fc.assert(
      fc.property(ticket, (original) => {
        const { extra: _extra, ...plain } = original;
        if (plain.points !== undefined) plain.points = Math.round(plain.points * 2) / 2;
        const front = splitDocument(serializeTicket(plain))?.yaml as string;
        expect(fastParseYamlMap(front)).toBeDefined();
      }),
    );
  });

  // Regression: a description holding a lone carriage return was written as it was and read
  // back as a line feed, so the ticket on disk was not the ticket Clara read.
  it('writes any line ending in a body as the line feed it will be read as', () => {
    const ending = fc.constantFrom('\r', '\r\n', '\n');
    fc.assert(
      fc.property(ticket, fc.array(ending, { minLength: 1, maxLength: 4 }), (original, ends) => {
        const withEndings = { ...original, body: `${original.body}${ends.join('x')}tail` };
        const text = serializeTicket(withEndings);
        expect(text.slice(0, -1)).not.toContain('\r');
        const read = parseTicket(text);
        expect(read.body).toBe(withEndings.body.replace(/\r\n?/g, '\n').replace(/^\n+/, ''));
        expect(serializeTicket(read)).toBe(text);
      }),
    );
  });

  it('survives a file saved with Windows line endings', () => {
    fc.assert(
      fc.property(ticket, (original) => {
        const text = serializeTicket(original);
        expect(parseTicket(text.replace(/\n/g, '\r\n'))).toEqual(original);
      }),
    );
  });
});

describe('the activity log', () => {
  const event: fc.Arbitrary<Event> = fc.record(
    {
      v: fc.constant(1 as const),
      // A ULID: its first character keeps the time within 48 bits, so it is 0 to 7.
      id: fc
        .tuple(
          fc.string({ unit: chars('01234567'), minLength: 1, maxLength: 1 }),
          fc.string({
            unit: chars('0123456789ABCDEFGHJKMNPQRSTVWXYZ'),
            minLength: 25,
            maxLength: 25,
          }),
        )
        .map(([first, rest]) => first + rest),
      ts: timestamp,
      actor: fc.constantFrom('sherwin', 'agent:claude', 'system'),
      kind: fc.constantFrom('created', 'moved', 'commented', 'a_kind_from_the_future'),
      ticket: fc.constantFrom('GEN-1', 'GEN-12'),
      data: fc.dictionary(safeKey, fc.jsonValue(), {
        minKeys: 1,
        maxKeys: 4,
        noNullPrototype: true,
      }),
    },
    { requiredKeys: ['v', 'id', 'ts', 'actor', 'kind'], noNullPrototype: true },
  );

  it('every event is one line, and reads back the same', () => {
    fc.assert(
      fc.property(fc.array(event, { maxLength: 5 }), (events) => {
        const lines = events.map(serializeEvent);
        for (const line of lines) expect(line).not.toMatch(/[\n\r]/);
        const read = parseLog(lines.map((line) => `${line}\n`).join(''));
        expect(read.problems).toEqual([]);
        expect(JSON.stringify(read.events)).toBe(
          JSON.stringify(JSON.parse(`[${lines.join(',')}]`)),
        );
        expect(read.events.map(serializeEvent)).toEqual(lines);
      }),
    );
  });

  it('never throws, whatever is in the file', () => {
    fc.assert(
      fc.property(fc.array(anyText, { maxLength: 6 }), (lines) => {
        const text = lines.join('\n');
        const { events, problems } = parseLog(text);
        // A lone carriage return ends a line too, as it does in a file from an old Mac.
        expect(events.length + problems.length).toBeLessThanOrEqual(
          text.split(/\r\n|\r|\n/).length,
        );
      }),
    );
  });
});

describe('ticket bodies', () => {
  const prose = fc
    .array(
      fc.oneof(
        fc.constantFrom('Next: session creation.', '', '- [ ] not a criterion here', '```', '~~~~'),
        singleLine.filter((line) => !/^ {0,3}#/.test(line)),
      ),
      { minLength: 1, maxLength: 5 },
    )
    .map((lines) => lines.join('\n').replace(/^\n+/, '').trimEnd())
    .filter((text) => text !== '');

  it('a section that was set can be read back, whatever the body held before', () => {
    fc.assert(
      fc.property(body, prose, (before, content) => {
        const after = setSection(before, 'Handoff', content);
        const read = getSection(after, 'Handoff') as string;
        expect(read.startsWith(content)).toBe(true);
        expect(setSection(after, 'Handoff', content)).toBe(after);
      }),
      { numRuns: 500 },
    );
  });

  it('removing a section leaves no trace of it', () => {
    fc.assert(
      fc.property(body, prose, (before, content) => {
        fc.pre(getSection(before, 'Notes') === undefined);
        const added = setSection(before, 'Notes', content);
        expect(getSection(added, 'Notes')).toBeDefined();
        expect(getSection(setSection(added, 'Notes', ''), 'Notes')).toBeUndefined();
      }),
    );
  });

  it('ticking a criterion changes that criterion and nothing else', () => {
    fc.assert(
      fc.property(body, fc.nat(), fc.boolean(), (text, pick, done) => {
        const before = parseCriteria(text);
        fc.pre(before.length > 0);
        const index = pick % before.length;
        const next = setCriteria(text, new Map([[index, done]])) as string;
        expect(parseCriteria(next)).toEqual(
          before.map((item, i) => (i === index ? { ...item, done } : item)),
        );
        expect(next.split('\n').length).toBe(text.split('\n').length);
      }),
      { numRuns: 500 },
    );
  });

  it('added criteria appear at the end of the list, and the old ones stay', () => {
    fc.assert(
      fc.property(body, fc.array(singleLine, { minLength: 1, maxLength: 3 }), (text, texts) => {
        const before = parseCriteria(text);
        const after = parseCriteria(addCriteria(text, texts));
        expect(after.slice(0, before.length)).toEqual(before);
        expect(after.slice(before.length)).toEqual(
          texts.map((item) => ({ text: item.replace(/\s+/g, ' ').trim(), done: false })),
        );
      }),
      { numRuns: 500 },
    );
  });
});
