import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import {
  frontEntries,
  normalizeText,
  readFront,
  splitDocument,
  writeDocument,
} from '../../../library/format/frontmatter.js';
import { AGENT_KEYS, agentFrontSchema } from '../../../library/model/schemas.js';

const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error('expected a ClaraError');
}

describe('normalizeText', () => {
  it('leaves clean text alone', () => {
    expect(normalizeText('a\nb\n')).toBe('a\nb\n');
  });

  it('turns every kind of line ending into a newline and drops a byte-order mark', () => {
    expect(normalizeText('a\r\nb\rc\n')).toBe('a\nb\nc\n');
    expect(normalizeText(`${BYTE_ORDER_MARK}a\r\n`)).toBe('a\n');
  });
});

describe('splitDocument', () => {
  it('splits front matter from the body', () => {
    expect(splitDocument('---\nid: GEN-1\n---\n\nHello.\n')).toEqual({
      yaml: 'id: GEN-1\n',
      body: 'Hello.',
    });
  });

  it('accepts a file with no body, with or without a final newline', () => {
    expect(splitDocument('---\nid: GEN-1\n---\n')).toEqual({ yaml: 'id: GEN-1\n', body: '' });
    expect(splitDocument('---\nid: GEN-1\n---')).toEqual({ yaml: 'id: GEN-1\n', body: '' });
    expect(splitDocument('---\n---\n')).toEqual({ yaml: '', body: '' });
  });

  it('trims blank lines around the body and keeps everything inside it', () => {
    const body = 'First.\n\n    indented code\n\n---\n\nAfter a rule.';
    expect(splitDocument(`---\nid: GEN-1\n---\n\n\n${body}\n\n\n`)?.body).toBe(body);
  });

  it('reads files saved on Windows or with spaces after the dashes', () => {
    expect(splitDocument('---  \r\nid: GEN-1\r\n--- \r\n\r\nHello.\r\n')).toEqual({
      yaml: 'id: GEN-1\n',
      body: 'Hello.',
    });
  });

  it.each([
    ['no fence at all', 'Just Markdown.\n'],
    ['a fence that never closes', '---\nid: GEN-1\n'],
    ['a single line', '---'],
    ['an empty file', ''],
    ['four dashes', '----\nid: GEN-1\n----\n'],
    ['text before the fence', 'Intro\n---\nid: GEN-1\n---\n'],
  ])('finds no front matter in %s', (_name, text) => {
    expect(splitDocument(text)).toBeUndefined();
  });
});

describe('writeDocument', () => {
  it('writes fences, fields, a blank line, the body and one final newline', () => {
    expect(writeDocument([['id', 'GEN-1']], '\n\nHello.\n\n')).toBe(
      '---\nid: GEN-1\n---\n\nHello.\n',
    );
  });

  it('writes no blank line when there is no body', () => {
    expect(writeDocument([['id', 'GEN-1']], '')).toBe('---\nid: GEN-1\n---\n');
    expect(writeDocument([['id', 'GEN-1']], ' \n\n')).toBe('---\nid: GEN-1\n---\n');
  });
});

describe('readFront', () => {
  const options = { what: 'agent profile', keys: AGENT_KEYS, keepNull: ['model'] };

  it('validates known keys and hands back the rest untouched', () => {
    const text =
      '---\nname: claude\nadapter: claude-code\nteam: platform\ncost: {"usd": 3}\n---\n\nBe careful.\n';
    expect(readFront(text, agentFrontSchema, options)).toEqual({
      front: {
        name: 'claude',
        adapter: 'claude-code',
        model: null,
        runtime: 'local',
        max_parallel: 1,
        permissions: 'guarded',
      },
      extra: { team: 'platform', cost: { usd: 3 } },
      body: 'Be careful.',
    });
  });

  it('leaves out `extra` when every key is known', () => {
    const result = readFront(
      '---\nname: claude\nadapter: claude-code\n---\n',
      agentFrontSchema,
      options,
    );
    expect('extra' in result).toBe(false);
  });

  it('treats an empty optional field as absent', () => {
    const text = '---\nname: claude\nadapter: claude-code\nruntime:\nmax_parallel: ~\n---\n';
    const { front } = readFront(text, agentFrontSchema, options);
    expect(front.runtime).toBe('local');
    expect(front.max_parallel).toBe(1);
  });

  it('turns a number into text for the keys that ask for it', () => {
    const text = '---\nname: claude\nadapter: 42\n---\n';
    const strict = caught(() => readFront(text, agentFrontSchema, options));
    expect(strict.code).toBe('PARSE_ERROR');
    const lenient = readFront(text, agentFrontSchema, { ...options, textKeys: ['adapter'] });
    expect(lenient.front.adapter).toBe('42');
  });

  it('says what is missing when there is no front matter', () => {
    const error = caught(() => readFront('Just words.\n', agentFrontSchema, options));
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toBe('The agent profile file has no front matter.');
    expect(error.hint).toContain('three dashes');
  });

  it('names the fields that are wrong', () => {
    const text = '---\nname: Claude\nadapter: claude-code\nmax_parallel: 99\n---\n';
    const error = caught(() => readFront(text, agentFrontSchema, options));
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toContain("The agent profile's front matter is not valid.");
    expect(error.message).toContain('name: must be an agent name');
    expect(error.message).toContain('max_parallel:');
  });
});

describe('frontEntries', () => {
  it('puts known keys in their fixed order and unknown keys after them', () => {
    const entries = frontEntries(
      ['id', 'title', 'status'],
      { status: 'todo', id: 'GEN-1', title: 'T', body: 'not a field' },
      { zeta: 1, alpha: 2, title: 'never wins' },
    );
    expect(entries).toEqual([
      ['id', 'GEN-1'],
      ['title', 'T'],
      ['status', 'todo'],
      ['zeta', 1],
      ['alpha', 2],
    ]);
  });

  it('works without unknown keys', () => {
    expect(frontEntries(['id'], { id: 'GEN-1' }, undefined)).toEqual([['id', 'GEN-1']]);
  });
});
