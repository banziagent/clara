import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { boardIgnored, keepPrivate, keptLines } from '../../../cli/private.js';
import { tempDir } from '../../helpers/tmp.js';

function repo(gitignore?: string): string {
  const dir = tempDir('clara-private-');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  if (gitignore !== undefined) writeFileSync(join(dir, '.gitignore'), gitignore);
  return dir;
}

const read = (dir: string) => readFileSync(join(dir, '.gitignore'), 'utf8');

describe('keeping the board on this machine', () => {
  it('writes its two lines into a new .gitignore, and takes exactly them out again', () => {
    const dir = repo();
    expect(keepPrivate(dir, '.clara', true)).toEqual({ changed: 'added', tracked: 0 });
    expect(read(dir)).toBe('# The Clara board, kept on this machine (brain.private)\n/.clara/\n');
    expect(boardIgnored(dir, '.clara')).toBe(true);
    // Twice is the same as once.
    expect(keepPrivate(dir, '.clara', true).changed).toBe('none');
    expect(keepPrivate(dir, '.clara', false).changed).toBe('removed');
    expect(read(dir)).toBe('');
    expect(boardIgnored(dir, '.clara')).toBe(false);
  });

  it("leaves the person's own lines alone, before and after its own", () => {
    const dir = repo('dist/\nnode_modules/');
    keepPrivate(dir, '.clara', true);
    expect(read(dir)).toBe(
      'dist/\nnode_modules/\n\n# The Clara board, kept on this machine (brain.private)\n/.clara/\n',
    );
    writeFileSync(join(dir, '.gitignore'), `${read(dir)}.env\n`);
    keepPrivate(dir, '.clara', false);
    expect(read(dir)).toBe('dist/\nnode_modules/\n.env\n');
  });

  it('never takes out a line someone else wrote', () => {
    const dir = repo('/.clara/\n');
    expect(keepPrivate(dir, '.clara', true).changed).toBe('none');
    expect(keepPrivate(dir, '.clara', false).changed).toBe('none');
    expect(read(dir)).toBe('/.clara/\n');
    expect(keptLines({ changed: 'none', tracked: 0 }, '.clara', false)[0]).toContain(
      'any other line that leaves it out stays',
    );
  });

  it('says how to untrack the files committed before', () => {
    const lines = keptLines({ changed: 'added', tracked: 3 }, '.clara', true);
    expect(lines).toEqual([
      'Added /.clara/ to .gitignore: the board is kept on this machine.',
      'Git still tracks the 3 files committed before. Run `git rm -r --cached .clara` and commit, to take them out of the repository and keep them here.',
    ]);
  });
});
