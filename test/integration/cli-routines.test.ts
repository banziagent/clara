/**
 * Routines as a person types them (D14): `clara routine list` says what is due, `clara routine
 * run` makes it once, and `clara work` makes it before it looks for work. The fixed clock is
 * Monday 2026-11-16.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const ROUTINES = [
  { name: 'deps-audit', every: 'weekly:mon', title: 'Audit the dependencies', priority: 'p1' },
  { name: 'retro', every: 'weekly:fri', title: 'Hold the retrospective' },
];

async function board(routines: unknown[] = ROUTINES) {
  const s = cliSession();
  const env = { CLARA_HOME: tempDir('clara-routines-home-') };
  await s.ok(['init', '--yes', '--key', 'APP'], { env });
  const file = join(s.dir, '.clara', 'config.json');
  writeFileSync(
    file,
    `${JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), routines }, null, 2)}\n`,
  );
  return { s, env };
}

describe('clara routine', () => {
  it('lists what is due, makes it once, and says so', async () => {
    const { s, env } = await board();
    const listed = await s.ok(['routine', 'list'], { env });
    expect(listed).toMatch(/deps-audit +weekly:mon +Audit the dependencies +due 2026-11-16/);
    expect(listed).toMatch(/retro +weekly:fri +Hold the retrospective +due 2026-11-13/);

    const dry = await s.ok(['routine', 'run', '--dry-run'], { env });
    expect(dry).toContain('Would create Audit the dependencies for deps-audit (2026-11-16)');
    expect(await s.ok(['list'], { env })).not.toContain('Audit the dependencies');

    const ran = await s.ok(['routine', 'run', 'deps-audit'], { env });
    expect(ran).toContain('Created APP-1 Audit the dependencies for deps-audit, 2026-11-16');
    expect(s.file('tickets/APP-1.md')).toContain('origin: routine:deps-audit/2026-11-16');
    expect(s.file('tickets/APP-1.md')).toContain('priority: p1');

    const rest = await s.ok(['routine', 'run'], { env });
    expect(rest).toContain('Created APP-2 Hold the retrospective for retro, 2026-11-13');
    expect(rest).toContain('1 other routine already had its ticket.');
    expect(await s.ok(['routine', 'run'], { env })).toContain(
      'Nothing is due: every routine has its ticket.',
    );
    expect(await s.ok(['routine', 'list'], { env })).toMatch(/deps-audit .*APP-1 for 2026-11-16/);

    const json = JSON.parse(await s.ok(['--json', 'routine', 'run'], { env }));
    expect(json).toMatchObject({ today: '2026-11-16', created: [], dry_run: false });
  });

  it('names the closest routine when one is misspelt, and says when there are none', async () => {
    const { s, env } = await board();
    const wrong = await s.clara(['routine', 'run', 'dep-audit'], { env });
    expect(wrong.code).not.toBe(0);
    expect(wrong.err).toContain('There is no routine dep-audit.');
    expect(wrong.err).toContain('Did you mean deps-audit?');
    const empty = await board([]);
    expect(await empty.s.ok(['routine', 'list'], { env: empty.env })).toContain(
      'The board has no routines.',
    );
  });
});
