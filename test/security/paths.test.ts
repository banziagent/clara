/**
 * D15, paths: "ids, attachment names and view names are validated; no input can reach outside
 * `.clara`." Driven through the command line, because that is where a stranger's input
 * arrives: an argument typed or pasted by a person, or passed by an agent, and a repository
 * cloned from someone else. Attachments come with D14 (M10) and are not built yet.
 */
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

/** Windows only lets some users create links; there the tests about links cannot run. */
const canLink = ((): boolean => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'clara-link-'));
  try {
    fs.symlinkSync(join(dir, 'target'), join(dir, 'link'));
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();

/** Every file and folder under `dir`, relative to it, sorted. */
function tree(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((path) => relative(dir, join(dir, path)).split('\\').join('/'))
    .sort();
}

/** Ways to name a place that is not a board record. */
const HOSTILE = [
  '../../outside/x',
  '../x',
  '..',
  '.',
  '/etc/passwd',
  'C:\\Windows\\win.ini',
  '\\\\server\\share\\x',
  'WEB-1/../../x',
  'WEB-1\\..\\x',
  'WEB-1%2f..%2fx',
  'WEB-1\u0000',
  'tickets/WEB-1',
  '~/x',
  'x'.repeat(5000),
];

describe('ids and names from the command line (D15)', () => {
  it('refuses every id or name that is not one, at every command that takes one', async () => {
    const s = cliSession();
    const outside = tempDir('clara-outside-');
    await s.ok(['init', '--yes', '--key', 'WEB']);
    await s.ok(['add', 'Sign-in links']);
    await s.ok(['sprint', 'create', 'Week one']);
    const before = tree(join(s.dir, '.clara'));

    const commands = (bad: string): string[][] => [
      ['show', bad],
      ['claim', bad],
      ['move', bad, 'done'],
      ['comment', bad, 'hello'],
      ['archive', bad],
      ['restore', bad],
      ['log', bad],
      ['link', '1', 'relates', bad],
      ['add', 'Child', '--parent', bad],
      ['add', 'Later', '--depends-on', bad],
      ['sprint', 'show', bad],
      ['sprint', 'start', bad],
      ['release', 'create', bad],
      ['release', 'show', bad],
      ['view', 'save', bad, 'status:todo'],
      ['view', 'delete', bad],
    ];
    for (const bad of HOSTILE) {
      for (const args of commands(bad)) {
        const result = await s.clara([...args, '--json']);
        // Refused: as a usage error, or as a record that does not exist. Never written.
        expect(result.code, `clara ${args.join(' ')}`).not.toBe(0);
        expect(result.out, `clara ${args.join(' ')}`).toBe('');
        const { error } = JSON.parse(result.err) as { error: { code: string } };
        expect(['INVALID_ID', 'INVALID_INPUT', 'INVALID_VALUE', 'NOT_FOUND', 'USAGE']).toContain(
          error.code,
        );
      }
    }
    expect(tree(join(s.dir, '.clara'))).toEqual(before);
    expect(tree(outside)).toEqual([]);
  });

  it('takes a name made of file-name characters only, and says which', async () => {
    const s = cliSession();
    await s.ok(['init', '--yes', '--key', 'WEB']);
    // A dot is allowed inside a name, never at an end or twice in a row, and a name Windows
    // keeps for a device would open that device there instead of a file.
    for (const bad of ['...', '.hidden', 'v1.', 'v1..2', 'CON', 'nul.txt', 'a b', 'é']) {
      for (const args of [
        ['view', 'save', bad, 'status:todo'],
        ['release', 'create', bad],
      ]) {
        const result = await s.clara(args);
        expect(result.code, `clara ${args.join(' ')}`).toBe(2);
        expect(result.err).toContain('start and end with a letter or digit, have no ".."');
      }
    }
    await s.ok(['view', 'save', 'my_view-2', 'status:todo']);
    await s.ok(['release', 'create', 'v1.0.2']);
    const files = tree(join(s.dir, '.clara'));
    expect(files).toContain('views/my_view-2.json');
    expect(files).toContain('releases/v1.0.2.md');
    expect(fs.readdirSync(s.dir)).toEqual(['.clara']);
  });
});

describe.skipIf(!canLink)('a repository that holds links (D15)', () => {
  it('refuses a .clara that is a link, and writes nothing where it points', async () => {
    const s = cliSession();
    const outside = tempDir('clara-outside-');
    fs.symlinkSync(outside, join(s.dir, '.clara'), 'dir');

    for (const args of [['init', '--yes', '--key', 'WEB'], ['add', 'One'], ['list'], []]) {
      const result = await s.clara(args);
      expect(result.code, `clara ${args.join(' ')}`).toBe(2);
      expect(result.err).toContain('is a symbolic link');
    }
    // A link to nothing is refused the same way, not written through.
    fs.rmSync(join(s.dir, '.clara'));
    fs.symlinkSync(join(outside, 'missing'), join(s.dir, '.clara'), 'dir');
    expect((await s.clara(['init', '--yes', '--key', 'WEB'])).code).toBe(2);
    expect(tree(outside)).toEqual([]);
  });

  it('never reads or writes through a link inside .clara', async () => {
    const s = cliSession();
    const outside = tempDir('clara-outside-');
    fs.writeFileSync(join(outside, 'secret.md'), 'TOKEN-0123456789\n');
    await s.ok(['init', '--yes', '--key', 'WEB']);
    await s.ok(['add', 'One']);
    // A ticket file that points at a secret, and a folder that points out of the board.
    fs.symlinkSync(join(outside, 'secret.md'), join(s.dir, '.clara', 'tickets', 'WEB-2.md'));
    fs.symlinkSync(outside, join(s.dir, '.clara', 'sprints'), 'dir');

    for (const args of [
      ['list', '--json'],
      ['show', '2', '--json'],
      ['doctor', '--json'],
      ['sprint', 'create', 'Week one'],
      ['add', 'Two'],
    ]) {
      const result = await s.clara(args);
      expect(result.out + result.err, `clara ${args.join(' ')}`).not.toContain('TOKEN-0123');
    }
    expect(tree(outside)).toEqual(['secret.md']);
    expect(fs.readFileSync(join(outside, 'secret.md'), 'utf8')).toBe('TOKEN-0123456789\n');
  });
});
