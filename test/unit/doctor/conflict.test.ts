import { describe, expect, it } from 'vitest';
import { hasConflict, splitConflict, unionOfConflict } from '../../../library/doctor/conflict.js';

const text = (...lines: string[]) => `${lines.join('\n')}\n`;

describe('conflict markers', () => {
  it('finds nothing in a file git merged cleanly', () => {
    const clean = text('title: Email links', '=======', 'A heading underline is not a conflict.');
    expect(hasConflict(clean)).toBe(false);
    expect(splitConflict(clean)).toBeUndefined();
    expect(unionOfConflict(clean)).toBeUndefined();
  });

  it('takes the two versions apart, with the shared lines in both', () => {
    const merged = text(
      'id: GEN-2',
      '<<<<<<< HEAD',
      'title: Password reset',
      '=======',
      'title: Email links',
      '>>>>>>> feature/links',
      'type: task',
    );
    expect(hasConflict(merged)).toBe(true);
    expect(splitConflict(merged)).toEqual({
      ours: text('id: GEN-2', 'title: Password reset', 'type: task'),
      theirs: text('id: GEN-2', 'title: Email links', 'type: task'),
    });
  });

  it('drops the ancestor lines a diff3 conflict shows', () => {
    const merged = text(
      '<<<<<<< ours',
      'status: done',
      '||||||| base',
      'status: todo',
      '=======',
      'status: in_review',
      '>>>>>>> theirs',
    );
    expect(splitConflict(merged)).toEqual({
      ours: text('status: done'),
      theirs: text('status: in_review'),
    });
  });

  it('reads markers with Windows line endings and without labels', () => {
    const merged = 'a\r\n<<<<<<<\r\nb\r\n=======\r\nc\r\n>>>>>>>\r\n';
    expect(splitConflict(merged)).toEqual({ ours: 'a\r\nb\r\n', theirs: 'a\r\nc\r\n' });
  });

  it('handles several conflicts in one file', () => {
    const merged = text(
      '<<<<<<< a',
      '1',
      '=======',
      '2',
      '>>>>>>> b',
      'x',
      '<<<<<<< a',
      '3',
      '=======',
      '4',
      '>>>>>>> b',
    );
    expect(splitConflict(merged)).toEqual({
      ours: text('1', 'x', '3'),
      theirs: text('2', 'x', '4'),
    });
  });

  it('leaves an unfinished conflict to a person', () => {
    for (const broken of [
      text('<<<<<<< HEAD', 'a', '======='),
      text('<<<<<<< HEAD', 'a', '>>>>>>> b'),
      text('a', '>>>>>>> b'),
    ]) {
      expect(hasConflict(broken), broken).toBe(false);
      expect(splitConflict(broken)).toBeUndefined();
    }
  });

  it('keeps every line of both sides once, as a union merge does', () => {
    const merged = text(
      '{"id":"1"}',
      '<<<<<<< HEAD',
      '{"id":"2"}',
      '',
      '{"id":"3"}',
      '=======',
      '{"id":"3"}',
      '{"id":"4"}',
      '>>>>>>> theirs',
    );
    expect(unionOfConflict(merged)).toBe(
      text('{"id":"1"}', '{"id":"2"}', '{"id":"3"}', '{"id":"4"}'),
    );
    expect(unionOfConflict(text('<<<<<<< a', '', '=======', '>>>>>>> b'))).toBe('');
  });
});
