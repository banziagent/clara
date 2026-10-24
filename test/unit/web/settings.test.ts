import { describe, expect, it } from 'vitest';
import {
  limitStatuses,
  numberOf,
  REVIEW_CHOICES,
  takenCheckName,
  withCheck,
  withPerson,
} from '../../../web/views/settings/facts.js';

const checks = [
  { name: 'test', run: 'npm test', timeout_s: 600 },
  { name: 'lint', run: 'npm run lint', timeout_s: 120 },
];

describe('the settings page', () => {
  it('offers every review mode the board knows, once each', () => {
    expect(REVIEW_CHOICES.map((choice) => choice.mode)).toEqual(['human', 'agent', 'gates']);
  });

  it('offers a limit for the working statuses, and for any other one set by hand', () => {
    expect(limitStatuses({})).toEqual(['todo', 'in_progress', 'blocked', 'in_review']);
    expect(limitStatuses({ done: 3, in_progress: 2 })).toEqual([
      'todo',
      'in_progress',
      'blocked',
      'in_review',
      'done',
    ]);
  });

  it('reads an empty field as no value and anything else as the board will judge it', () => {
    expect(numberOf('')).toBeUndefined();
    expect(numberOf('   ')).toBeUndefined();
    expect(numberOf(' 3 ')).toBe(3);
    expect(numberOf('1.5')).toBe(1.5);
    expect(numberOf('three')).toBeNaN();
  });

  it('adds a person once', () => {
    expect(withPerson(['ada'], 'bharat')).toEqual(['ada', 'bharat']);
    expect(withPerson(['ada', 'bharat'], 'bharat')).toBeUndefined();
  });

  it('changes one check by its name and keeps the others and their order', () => {
    expect(withCheck(checks, 'lint', { timeout_s: 60 })).toEqual([
      checks[0],
      { name: 'lint', run: 'npm run lint', timeout_s: 60 },
    ]);
    expect(withCheck(checks, 'gone', { run: 'true' })).toBeUndefined();
    expect(checks[1]?.timeout_s).toBe(120);
  });

  it('says a check name is taken only when it is', () => {
    expect(takenCheckName(checks, '')).toBeUndefined();
    expect(takenCheckName(checks, 'build')).toBeUndefined();
    expect(takenCheckName(checks, ' test ')).toBe('There is a check called test already.');
  });
});
