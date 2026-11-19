/**
 * `clara import` against the fixtures of `library/import` (D14): a preview writes nothing,
 * --apply makes the tickets with their links, and importing again makes only what is new.
 */
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';
import { fixturePath } from '../helpers/fixtures.js';
import { tempDir } from '../helpers/tmp.js';

const JIRA = fixturePath('import/jira/issues.csv');

async function board() {
  const s = cliSession({ git: true });
  const env = { CLARA_HOME: tempDir('clara-import-home-') };
  await s.ok(['init', '--yes', '--key', 'APP'], { env });
  return { s, env };
}

describe('clara import', { timeout: 120_000 }, () => {
  it('previews by default, makes the tickets with --apply, and makes them once', async () => {
    const { s, env } = await board();
    const preview = await s.ok(['import', 'jira', JIRA], { env });
    expect(preview).toContain('Would import');
    expect(preview).toContain('Checkout launch (SHOP-1, in_progress)');
    expect(preview).toContain('Skipped');
    expect(preview).toContain('Nothing was written. Run it again with --apply');
    expect(await s.ok(['list', '--json'], { env })).not.toContain('Checkout launch');

    const json = JSON.parse(await s.ok(['--json', 'import', 'jira', JIRA, '--apply'], { env }));
    expect(json.applied).toBe(true);
    const made = new Map<string, string>(
      json.created.map((item: { original_id: string; ticket: string }) => [
        item.original_id,
        item.ticket,
      ]),
    );
    const epic = made.get('SHOP-1') as string;
    const story = made.get('SHOP-2') as string;
    expect(epic).toBe('APP-1');
    const file = s.file(`tickets/${story}.md`);
    expect(file).toContain('origin: jira:SHOP-2');
    expect(file).toContain(`parent: ${epic}`);
    expect(s.file(`tickets/${epic}.md`)).toContain('status: in_progress');

    const again = await s.ok(['import', 'jira', JIRA, '--apply'], { env });
    expect(again).toContain('Nothing new to import from Jira.');
    expect(again).toContain(`SHOP-1 as ${epic}`);
    expect(await s.ok(['log'], { env })).toMatch(/imported \d+ tickets from Jira/);
    const doctor = await s.clara(['doctor'], { env });
    expect(doctor.code).toBe(0);
  });

  it('reads a Backlog.md folder by the paths inside it', async () => {
    const { s, env } = await board();
    const out = await s.ok(['import', 'backlog-md', fixturePath('import/backlog-md/backlog')], {
      env,
    });
    expect(out).toContain('Set up the project');
    expect(out).not.toContain('Old idea');
  });

  it('refuses a symbolic link, a missing path and an unknown source', async () => {
    const { s, env } = await board();
    const link = join(tempDir('clara-import-link-'), 'issues.csv');
    symlinkSync(JIRA, link);
    const linked = await s.clara(['import', 'jira', link], { env });
    expect(linked.code).not.toBe(0);
    expect(linked.err).toContain('is a symbolic link, which Clara does not follow.');
    const missing = await s.clara(['import', 'jira', 'nowhere.csv'], { env });
    expect(missing.err).toContain('There is no file or folder');
    const unknown = await s.clara(['import', 'asana', JIRA], { env });
    expect(unknown.err).toContain('Clara cannot import from "asana".');
  });
});
