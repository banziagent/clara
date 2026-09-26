import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import {
  assertKey,
  assertSlug,
  formatActor,
  isAgentActor,
  isAgentName,
  isPersonName,
  isSlug,
  isSprintId,
  isTicketId,
  normalizeSprintId,
  normalizeTicketId,
  parseActor,
  slugify,
  splitTicketId,
  sprintNumber,
  ticketId,
  ticketNumber,
  tryParseActor,
} from '../../../library/model/ids.js';

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof ClaraError) return error.code;
    throw error;
  }
  return 'no error';
}

describe('project keys', () => {
  it('accepts short capital keys', () => {
    expect(assertKey('GEN')).toBe('GEN');
    expect(assertKey('A1')).toBe('A1');
  });

  it.each(['gen', 'G', '1AB', 'TOOLONGKEY', 'GE-N', ''])('refuses %j', (key) => {
    expect(codeOf(() => assertKey(key))).toBe('INVALID_INPUT');
  });
});

describe('ticket ids', () => {
  it('splits and rebuilds an id', () => {
    expect(splitTicketId('GEN-12')).toEqual({ key: 'GEN', number: 12 });
    expect(ticketId('GEN', 12)).toBe('GEN-12');
    expect(ticketNumber('GEN-12')).toBe(12);
    expect(ticketNumber('nonsense')).toBe(0);
  });

  it.each(['GEN-0', 'GEN-012', 'gen-12', 'GEN12', 'GEN-', '../GEN-1', 'GEN-1/..', 'GEN-1.md'])(
    'does not treat %j as an id',
    (id) => {
      expect(isTicketId(id)).toBe(false);
    },
  );

  it('accepts the three forms the CLI promises', () => {
    expect(normalizeTicketId('12', 'GEN')).toBe('GEN-12');
    expect(normalizeTicketId('#12', 'GEN')).toBe('GEN-12');
    expect(normalizeTicketId('gen-12', 'GEN')).toBe('GEN-12');
    expect(normalizeTicketId(' GEN-12 ', 'GEN')).toBe('GEN-12');
  });

  it('says which project an id from another board belongs to', () => {
    try {
      normalizeTicketId('WEB-3', 'GEN');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ClaraError);
      const err = error as ClaraError;
      expect(err.code).toBe('INVALID_ID');
      expect(err.message).toContain('WEB');
      expect(err.hint).toContain('GEN-12');
    }
  });

  it.each(['', 'twelve', '0', '-3', 'GEN-1; rm -rf', '../../etc/passwd'])('refuses %j', (id) => {
    expect(codeOf(() => normalizeTicketId(id, 'GEN'))).toBe('INVALID_ID');
  });
});

describe('sprint ids', () => {
  it('accepts 3, s3 and S3', () => {
    expect(normalizeSprintId('3')).toBe('S3');
    expect(normalizeSprintId('s3')).toBe('S3');
    expect(normalizeSprintId('S3')).toBe('S3');
    expect(isSprintId('S3')).toBe(true);
    expect(sprintNumber('S3')).toBe(3);
    expect(sprintNumber('sprint')).toBe(0);
  });

  it.each(['S0', 'S', 'sprint-3', '', 'S3/..'])('refuses %j', (id) => {
    expect(codeOf(() => normalizeSprintId(id))).toBe('INVALID_ID');
  });
});

describe('names that become file names', () => {
  it.each(['v0.2.0', 'mine', 'needs-review', 'a', 'Q4_plan'])('accepts %j', (name) => {
    expect(isSlug(name)).toBe(true);
    expect(assertSlug(name, 'view')).toBe(name);
  });

  it.each([
    '',
    '.',
    '..',
    '.hidden',
    'trailing.',
    'a/b',
    'a\\b',
    'a..b',
    'has space',
    'nul',
    'CON',
    'com1.txt',
    'x'.repeat(65),
    'tab\there',
    'nul\0byte',
  ])('refuses %j', (name) => {
    expect(isSlug(name)).toBe(false);
    expect(codeOf(() => assertSlug(name, 'view'))).toBe('INVALID_INPUT');
  });
});

describe('actors', () => {
  it('reads people, agents and the system', () => {
    expect(parseActor('sherwin')).toEqual({ kind: 'person', name: 'sherwin' });
    expect(parseActor('@bharat')).toEqual({ kind: 'person', name: 'bharat' });
    expect(parseActor('agent:claude')).toEqual({ kind: 'agent', name: 'claude' });
    expect(parseActor('system')).toEqual({ kind: 'system', name: 'system' });
  });

  it('round-trips through its string form', () => {
    for (const text of ['sherwin', 'agent:claude-2', 'system', 'Zoë', '李雷']) {
      expect(formatActor(parseActor(text))).toBe(text);
    }
  });

  it.each(['', 'two words', 'agent:', 'agent:Has Caps', 'agent:../x', 'agent', 'a/b'])(
    'refuses %j',
    (text) => {
      expect(tryParseActor(text)).toBeUndefined();
      expect(codeOf(() => parseActor(text))).toBe('INVALID_INPUT');
    },
  );

  it('never lets a person be named like an agent or the system', () => {
    expect(isPersonName('system')).toBe(false);
    expect(isPersonName('agent')).toBe(false);
    expect(isPersonName('agentsmith')).toBe(true);
    expect(isAgentName('claude')).toBe(true);
    expect(isAgentName('nul')).toBe(false);
    expect(isAgentActor('agent:claude')).toBe(true);
    expect(isAgentActor('sherwin')).toBe(false);
    expect(isAgentActor(undefined)).toBe(false);
  });
});

describe('slugify', () => {
  it('makes a branch-safe slug', () => {
    expect(slugify('Add email sign-in!')).toBe('add-email-sign-in');
    expect(slugify('  Crème brûlée  ')).toBe('creme-brulee');
    expect(slugify('***')).toBe('');
  });

  it('cuts long titles without a trailing dash', () => {
    expect(slugify('one two three four five', 8)).toBe('one-two');
  });
});
