/**
 * `clara github setup` (D12, D-133, D-134): the workflows a person picks, written from Clara's
 * templates with this version and the board's base branch, never over one that differs without
 * --force, and never outside the repository.
 */
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME, VERSION } from '../../library/version.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

/** Windows only lets some users create links, and then the tests about links cannot run. */
const canLink = ((): boolean => {
  const dir = mkdtempSync(join(tmpdir(), 'clara-link-'));
  try {
    symlinkSync(join(dir, 'target'), join(dir, 'link'));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();

async function board(): Promise<CliSession> {
  const s = cliSession({ git: true });
  await s.ok(['init', '--yes', '--key', 'APP', '--name', 'Ledger']);
  return s;
}

const folder = (s: CliSession) => join(s.dir, '.github', 'workflows');
const workflow = (s: CliSession, name: string) =>
  readFileSync(join(folder(s), `clara-${name}.yml`), 'utf8');

describe('clara github setup', () => {
  it('writes validate and sync, running this version for the base branch', async () => {
    const s = await board();
    const result = await s.clara(['github', 'setup']);
    expect(result.code).toBe(0);
    expect(result.out).toContain(
      'Wrote 2 workflows into .github/workflows: clara-validate.yml, clara-sync.yml.',
    );
    expect(result.out).toContain(
      `They run ${PACKAGE_NAME}@${VERSION} from npm, for the base branch main.`,
    );
    expect(result.out).toContain('a protected branch must let GitHub Actions push');
    expect(readdirSync(folder(s)).sort()).toEqual(['clara-sync.yml', 'clara-validate.yml']);
    const sync = workflow(s, 'sync');
    expect(sync).toContain(`run: npx --yes ${PACKAGE_NAME}@${VERSION} github action sync`);
    expect(sync).toContain('branches: ["main"]');
    expect(sync).not.toContain('__');
    // Nothing is committed: the person reads the workflows first.
    expect(s.git('status', '--porcelain', '--', '.github')).toContain('?? .github/');
  });

  it('writes each workflow named, all six with all, for the branch the board names', async () => {
    const s = await board();
    await s.ok(['config', 'conductor.base_branch', 'trunk']);
    const result = await s.clara(['github', 'setup', 'all', '--json']);
    expect(result.code).toBe(0);
    const report = JSON.parse(result.out) as {
      written: { name: string; file: string }[];
      base_branch: string;
      needs: string[];
    };
    expect(report.written.map((each) => each.name)).toEqual([
      'validate',
      'sync',
      'routines',
      'work',
      'publish',
      'digest',
    ]);
    expect(report.base_branch).toBe('trunk');
    expect(report.needs.join(' ')).toContain('ANTHROPIC_API_KEY');
    expect(report.needs.join(' ')).toContain('CLARA_WEBHOOK_URL');
    expect(workflow(s, 'publish')).toContain('branches: ["trunk"]');

    const some = await board();
    await some.ok(['github', 'setup', 'digest', 'publish']);
    expect(readdirSync(folder(some)).sort()).toEqual(['clara-digest.yml', 'clara-publish.yml']);
  });

  it('leaves a workflow that is as it would write it, and says so', async () => {
    const s = await board();
    await s.ok(['github', 'setup']);
    const again = await s.clara(['github', 'setup']);
    expect(again.code).toBe(0);
    expect(again.out).toContain(
      'clara-validate.yml, clara-sync.yml are as this version writes them already.',
    );
    expect(again.out).not.toContain('Wrote');
  });

  it('never writes over a workflow that differs without --force', async () => {
    const s = await board();
    await s.ok(['github', 'setup']);
    const path = join(folder(s), 'clara-sync.yml');
    const changed = `${readFileSync(path, 'utf8')}# a person's change\n`;
    writeFileSync(path, changed);
    const refused = await s.clara(['github', 'setup', '--json']);
    expect(refused.code).not.toBe(0);
    expect(JSON.parse(refused.err).error.code).toBe('UNSAFE_EDIT');
    expect(refused.err).toContain('.github/workflows/clara-sync.yml differs');
    expect(readFileSync(path, 'utf8')).toBe(changed);

    // Naming only the other workflow is fine; --force replaces it.
    expect((await s.clara(['github', 'setup', 'validate'])).code).toBe(0);
    const forced = await s.clara(['github', 'setup', '--force']);
    expect(forced.code).toBe(0);
    expect(forced.out).toContain('Wrote 1 workflow into .github/workflows: clara-sync.yml.');
    expect(readFileSync(path, 'utf8')).not.toContain("a person's change");
  });

  it.skipIf(!canLink)('refuses a workflows folder that links outside the repository', async () => {
    const s = await board();
    const outside = tempDir('clara-setup-outside-');
    mkdirSync(join(s.dir, '.github'));
    symlinkSync(outside, join(s.dir, '.github', 'workflows'), 'dir');
    const result = await s.clara(['github', 'setup', '--json']);
    expect(result.code).not.toBe(0);
    expect(JSON.parse(result.err).error.code).toBe('INVALID_PATH');
    expect(readdirSync(outside)).toEqual([]);
  });

  it.skipIf(!canLink)('refuses a workflow file that is a link', async () => {
    const s = await board();
    const outside = join(tempDir('clara-setup-outside-'), 'target.yml');
    writeFileSync(outside, 'name: theirs\n');
    mkdirSync(folder(s), { recursive: true });
    symlinkSync(outside, join(folder(s), 'clara-sync.yml'));
    const result = await s.clara(['github', 'setup', '--force', '--json']);
    expect(result.code).not.toBe(0);
    expect(JSON.parse(result.err).error.code).toBe('INVALID_PATH');
    expect(readFileSync(outside, 'utf8')).toBe('name: theirs\n');
  });

  it('refuses a workflow it does not have', async () => {
    const s = await board();
    const result = await s.clara(['github', 'setup', 'deploy', '--json']);
    expect(result.code).not.toBe(0);
    expect(JSON.parse(result.err).error.code).toBe('INVALID_INPUT');
    expect(result.err).toContain('validate, sync, routines, work, publish, digest');
  });

  it('is open to an agent setting the repository up for a person (D-157)', async () => {
    const s = await board();
    const result = await s.clara(['github', 'setup', '--as', 'agent:claude']);
    expect(result.code).toBe(0);
    expect(readdirSync(folder(s)).sort()).toEqual(['clara-sync.yml', 'clara-validate.yml']);
  });
});
