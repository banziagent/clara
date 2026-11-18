/** `clara badge` (D12, D-131) on a real board: the sprint's progress, to stdout or a file. */
import { existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BADGE_COLOURS, badgeSvg } from '../../library/export/badge.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

/** A sprint of three tickets, five points, one done. */
async function board(): Promise<CliSession> {
  const s = cliSession();
  await s.ok(['init', '--yes', '--key', 'APP']);
  await s.ok(['sprint', 'create', 'Sign-in week', '--start', '2026-11-16', '--end', '2026-11-27']);
  await s.ok(['add', 'Send sign-in links by email', '--sprint', 'S1', '--points', '3']);
  await s.ok(['add', 'Expire sign-in links', '--sprint', 'S1', '--points', '2']);
  await s.ok(['add', 'Rate-limit sign-in attempts', '--sprint', 'S1']);
  await s.ok(['add', 'Dark mode for settings']);
  await s.ok(['sprint', 'start', 'S1']);
  await s.ok(['move', '1', 'done']);
  return s;
}

describe('clara badge', () => {
  it("prints the active sprint's points as an SVG, and nothing else", async () => {
    const s = await board();
    const out = await s.ok(['badge']);
    expect(out).toBe(badgeSvg({ label: 'Sign-in week', value: '3 of 5 points', tone: 'running' }));
    expect(out).toContain(`fill="${BADGE_COLOURS.running}"`);
  });

  it('writes it to a file in the repository, and says what it drew', async () => {
    const s = await board();
    const out = await s.ok(['badge', '--out', 'docs/badge.svg']);
    expect(out.trim()).toBe('Wrote docs/badge.svg: Sign-in week, 3 of 5 points.');
    expect(readFileSync(join(s.dir, 'docs', 'badge.svg'), 'utf8')).toBe(await s.ok(['badge']));

    const json = JSON.parse(await s.ok(['badge', 'S1', '--json']));
    expect(json).toMatchObject({ label: 'Sign-in week', value: '3 of 5 points', tone: 'running' });
    expect(json.svg).toMatch(/^<svg /);
  });

  it('refuses to write outside the repository or into .git', async () => {
    const s = await board();
    const refusals: [string, string][] = [
      ['../badge.svg', 'is outside the repository'],
      [join(s.dir, '..', 'badge.svg'), 'is outside the repository'],
      ['.git/badge.svg', "is inside git's own folder"],
      ['.', 'is the repository itself'],
    ];
    for (const [out, said] of refusals) {
      const refused = await s.clara(['badge', '--out', out, '--json']);
      expect(refused.code, out).toBe(2);
      expect(JSON.parse(refused.err).error.code).toBe('INVALID_PATH');
      expect(refused.err).toContain(said);
    }
    expect(existsSync(join(s.dir, '..', 'badge.svg'))).toBe(false);
    expect(existsSync(join(s.dir, '.git', 'badge.svg'))).toBe(false);
  });

  it('never writes through a link out of the repository', async () => {
    const s = await board();
    const outside = tempDir('clara-badge-outside-');
    const theirs = join(outside, 'profile');
    writeFileSync(theirs, 'export PATH=/usr/bin\n');
    // As a repository a stranger wrote could hold them: a folder and a file that lead out.
    symlinkSync(outside, join(s.dir, 'docs'), 'dir');
    symlinkSync(theirs, join(s.dir, 'badge.svg'));
    // A link that stays inside is still not written through.
    writeFileSync(join(s.dir, 'README.md'), '# app\n');
    symlinkSync(join(s.dir, 'README.md'), join(s.dir, 'readme.svg'));
    const refusals: [string, string][] = [
      ['docs/badge.svg', 'is outside the repository'],
      ['badge.svg', 'is outside the repository'],
      ['readme.svg', 'readme.svg is a link or not a plain file'],
    ];
    for (const [out, said] of refusals) {
      const refused = await s.clara(['badge', '--out', out, '--json']);
      expect(refused.code, out).toBe(2);
      expect(JSON.parse(refused.err).error.code, out).toBe('INVALID_PATH');
      expect(refused.err, out).toContain(said);
    }
    expect(readdirSync(outside)).toEqual(['profile']);
    expect(readFileSync(theirs, 'utf8')).toBe('export PATH=/usr/bin\n');
    expect(readFileSync(join(s.dir, 'README.md'), 'utf8')).toBe('# app\n');
  });

  it('counts open tickets when no sprint is running, and names a missing sprint', async () => {
    const s = cliSession();
    await s.ok(['init', '--yes', '--key', 'APP']);
    await s.ok(['add', 'Send sign-in links by email']);
    await s.ok(['add', 'Expire sign-in links']);
    expect(await s.ok(['badge'])).toBe(
      badgeSvg({ label: 'tickets', value: '2 open', tone: 'idle' }),
    );

    const missing = await s.clara(['badge', 'S9']);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('There is no sprint S9.');
  });
});
