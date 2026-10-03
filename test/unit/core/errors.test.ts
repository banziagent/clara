import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ClaraError,
  closest,
  distance,
  ERROR_CODES,
  fail,
  isClaraError,
  kindOf,
  toClaraError,
} from '../../../library/errors.js';
import { fc } from '../../helpers/property.js';

describe('errors', () => {
  it('maps kinds to the CLI exit codes 2, 3 and 1', () => {
    expect(fail('INVALID_INPUT', 'm', 'h').exitCode).toBe(2);
    expect(fail('CLAIM_HELD', 'm', 'h').exitCode).toBe(3);
    expect(fail('NOT_FOUND', 'm', 'h').exitCode).toBe(1);
  });

  it('gives every code a kind and a meaning', () => {
    const kinds = new Map<string, number>();
    for (const code of Object.keys(ERROR_CODES) as (keyof typeof ERROR_CODES)[]) {
      expect(['usage', 'refused', 'error']).toContain(kindOf(code));
      expect(ERROR_CODES[code].length).toBeGreaterThan(10);
      kinds.set(kindOf(code), (kinds.get(kindOf(code)) ?? 0) + 1);
    }
    // Every kind is in use, and the kinds named in the comments of the table hold.
    expect([...kinds.keys()].sort()).toEqual(['error', 'refused', 'usage']);
    expect(kindOf('UNKNOWN_COMMAND')).toBe('usage');
    expect(kindOf('UNDO_CHANGED')).toBe('refused');
    expect(kindOf('CONFLICT')).toBe('error');
  });

  it('lists only codes that some code path raises', () => {
    // The CLI reference lists every code, so a code kept for a feature not built yet would
    // document an error nothing can give.
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    let sources = '';
    for (const folder of ['library', 'cli', 'mcp', 'server', 'web', 'action']) {
      if (!existsSync(join(root, folder))) continue;
      for (const file of readdirSync(join(root, folder), { recursive: true }) as string[]) {
        if (!/\.tsx?$/.test(file) || join(folder, file) === join('library', 'errors.ts')) continue;
        sources += readFileSync(join(root, folder, file), 'utf8');
      }
    }
    const unraised = Object.keys(ERROR_CODES).filter(
      (code) => !sources.includes(`'${code}'`) && !sources.includes(`"${code}"`),
    );
    expect(unraised).toEqual([]);
  });

  it('serialises to code, kind, message and hint, with details only when present', () => {
    expect(fail('CLAIM_HELD', 'GEN-1 is held by ana.', 'Pick another ticket.').toJSON()).toEqual({
      code: 'CLAIM_HELD',
      kind: 'refused',
      message: 'GEN-1 is held by ana.',
      hint: 'Pick another ticket.',
    });
    expect(fail('NOT_FOUND', 'm', 'h', { id: 'GEN-9' }).toJSON().details).toEqual({ id: 'GEN-9' });
  });

  it('prints the message and then the hint', () => {
    expect(fail('NOT_FOUND', 'No ticket GEN-9.', 'Did you mean GEN-8?').toText()).toBe(
      'No ticket GEN-9.\nDid you mean GEN-8?',
    );
    expect(fail('NOT_FOUND', 'No ticket GEN-9.', '').toText()).toBe('No ticket GEN-9.');
  });

  it('wraps anything thrown so no door shows a stack trace', () => {
    const original = fail('LOCKED', 'm', 'h');
    expect(toClaraError(original)).toBe(original);
    const wrapped = toClaraError(new TypeError('x is not a function'));
    expect(wrapped).toBeInstanceOf(ClaraError);
    expect(wrapped.code).toBe('INTERNAL');
    expect(wrapped.message).toContain('x is not a function');
    expect(wrapped.hint).toContain('clara doctor');
    expect(toClaraError('plain string').message).toContain('plain string');
    expect(isClaraError(wrapped)).toBe(true);
    expect(isClaraError(new Error('no'))).toBe(false);
  });
});

describe('near-miss suggestions', () => {
  it('measures edit distance', () => {
    expect(distance('claim', 'claim')).toBe(0);
    expect(distance('', 'abc')).toBe(3);
    expect(distance('abc', '')).toBe(3);
    expect(distance('clam', 'claim')).toBe(1);
    expect(distance('kitten', 'sitting')).toBe(3);
  });

  it('counts a swap of two neighbouring letters as one edit', () => {
    // Regression: `clara mvoe` offered nothing, because a swap cost two edits.
    expect(distance('mvoe', 'move')).toBe(1);
    expect(distance('ab', 'ba')).toBe(1);
    expect(distance('stauts', 'status')).toBe(1);
    expect(distance('ca', 'abc')).toBe(3);
    expect(closest('mvoe', ['move', 'show', 'list'])).toBe('move');
    expect(closest('stauts', ['status', 'standup'])).toBe('status');
  });

  it('does not let a two-letter alias win as a prefix', () => {
    // Regression: `clara lsit` suggested `clara ls`, because "lsit" begins with "ls".
    expect(closest('lsit', ['list', 'ls'])).toBe('list');
    expect(closest('lsit', ['ls', 'list'])).toBe('list');
    expect(closest('listt', ['ls', 'list'])).toBe('list');
    expect(closest('a', ['assignee', 'ls'])).toBe('assignee');
  });

  it('measures the same distance both ways, and never more than the longer length', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), fc.string({ maxLength: 12 }), (a, b) => {
        const there = distance(a, b);
        expect(distance(b, a)).toBe(there);
        expect(there).toBeLessThanOrEqual(Math.max(a.length, b.length));
        expect(there).toBeGreaterThanOrEqual(Math.abs(a.length - b.length));
        expect(there === 0).toBe(a === b);
      }),
    );
  });

  it('suggests the closest candidate when it is plausibly a typo', () => {
    const commands = ['claim', 'complete', 'comment', 'checkpoint', 'list'];
    expect(closest('clam', commands)).toBe('claim');
    expect(closest('comp', commands)).toBe('complete');
    expect(closest('LIST', commands)).toBe('list');
    expect(closest('zzzzzz', commands)).toBeUndefined();
    expect(closest('x', [])).toBeUndefined();
  });

  it('prefers an exact match, then the nearest in length, and ignores empty strings', () => {
    expect(closest('LIST', ['listing', 'list'])).toBe('list');
    expect(closest('lis', ['listing', 'list'])).toBe('list');
    expect(closest('', ['claim', 'list'])).toBeUndefined();
    expect(closest('anything', ['', 'x'])).toBeUndefined();
    expect(closest('clam', ['', 'claim'])).toBe('claim');
  });
});
