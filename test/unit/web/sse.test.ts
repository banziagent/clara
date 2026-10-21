/** The page's own reader of Server-Sent Events, against the WHATWG parsing rules Clara needs. */
import { describe, expect, it } from 'vitest';
import { sseParser } from '../../../web/client/sse.js';

function read(chunks: string[]): [string, string][] {
  const seen: [string, string][] = [];
  const parser = sseParser((event, data) => seen.push([event, data]));
  for (const chunk of chunks) parser.push(chunk);
  return seen;
}

describe('sseParser', () => {
  it('reads named events and joins data lines', () => {
    expect(
      read(['event: board\ndata: {"a":1}\n\n', 'event: patch\ndata: one\ndata: two\n\n']),
    ).toEqual([
      ['board', '{"a":1}'],
      ['patch', 'one\ntwo'],
    ]);
  });

  it('calls an unnamed event a message and skips comments', () => {
    expect(read([': heartbeat\n\n', 'data: hello\n\n'])).toEqual([['message', 'hello']]);
  });

  it('accepts every line ending, even split across chunks', () => {
    expect(read(['event: a\r\ndata: 1\r\n\r\n'])).toEqual([['a', '1']]);
    expect(read(['event: b\rdata: 2\r\r'])).toEqual([['b', '2']]);
    expect(read(['event: c\r', '\ndata: 3\r', '\n\r', '\n'])).toEqual([['c', '3']]);
  });

  it('waits for the blank line before dispatching, across any split', () => {
    const text = 'event: patch\ndata: {"from":"a","to":"b"}\n\n';
    for (let cut = 1; cut < text.length; cut++) {
      expect(read([text.slice(0, cut), text.slice(cut)]), `cut at ${cut}`).toEqual([
        ['patch', '{"from":"a","to":"b"}'],
      ]);
    }
  });

  it('keeps a value with no space after the colon, and a field with no colon', () => {
    expect(read(['data:x\n\n'])).toEqual([['message', 'x']]);
    expect(read(['data\n\n'])).toEqual([['message', '']]);
  });

  it('does not dispatch an event with no data, and resets the name after each event', () => {
    expect(read(['event: lonely\n\n', 'data: after\n\n'])).toEqual([['message', 'after']]);
  });
});
