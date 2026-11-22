/**
 * `clara init` in a repository that keeps another tool's board (D14): Beads' `.beads/issues.jsonl`
 * or Backlog.md's `backlog/` folder. At a terminal it offers to import, and imports only on a yes;
 * otherwise it names the command. Nothing is imported unasked.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';

// A path, not a URL's: on Windows `pathname` is `/D:/a/...`, which `join` makes `D:\D:\a\...`.
const fixtures = fileURLToPath(new URL('../fixtures/import/', import.meta.url));

function withBeads(dir: string): void {
  mkdirSync(join(dir, '.beads'));
  cpSync(join(fixtures, 'beads', 'issues.jsonl'), join(dir, '.beads', 'issues.jsonl'));
}

// A board with no tickets has no tickets folder yet.
const tickets = (dir: string) => {
  const folder = join(dir, '.clara', 'tickets');
  return existsSync(folder) ? readdirSync(folder) : [];
};

describe('clara init with another tool’s board', { timeout: 120_000 }, () => {
  it('names the import command without a terminal, and imports nothing', async () => {
    const s = cliSession({ git: true });
    withBeads(s.dir);
    cpSync(join(fixtures, 'backlog-md', 'backlog'), join(s.dir, 'backlog'), { recursive: true });
    const out = await s.ok(['init', '--yes', '--key', 'GEN'], { env: { NO_COLOR: '1' } });
    expect(out).toContain('clara import beads .beads/issues.jsonl (Beads keeps its tickets here)');
    expect(out).toContain('clara import backlog-md backlog (Backlog.md keeps its tickets here)');
    expect(s.asked).toEqual([]);
    expect(tickets(s.dir)).toEqual([]);
  });

  it('lists what it found in --json', async () => {
    const s = cliSession({ git: true });
    withBeads(s.dir);
    const json = JSON.parse(await s.ok(['init', '--yes', '--key', 'GEN', '--json']));
    expect(json.exports).toEqual([{ source: 'beads', name: 'Beads', path: '.beads/issues.jsonl' }]);
  });

  it('imports at a terminal on a yes', async () => {
    const s = cliSession({ git: true });
    withBeads(s.dir);
    s.answers.push('', 'GEN', 'y');
    const out = await s.ok(['init'], { tty: true, env: { NO_COLOR: '1' } });
    expect(s.asked.at(-1)).toBe('Import the Beads tickets in .beads/issues.jsonl? [y/N] ');
    expect(out).toMatch(/Imported \d+ tickets from Beads:/);
    expect(tickets(s.dir).length).toBeGreaterThan(0);
    expect(await s.ok(['log'])).toMatch(/imported \d+ tickets from Beads/);
  });

  it('leaves the export alone on no, or on just Enter', async () => {
    const s = cliSession({ git: true });
    withBeads(s.dir);
    s.answers.push('', 'GEN', '');
    const out = await s.ok(['init'], { tty: true, env: { NO_COLOR: '1' } });
    expect(out).toContain(
      'Left .beads/issues.jsonl alone. Import it later with clara import beads .beads/issues.jsonl.',
    );
    expect(tickets(s.dir)).toEqual([]);
  });

  it('does not offer an export reached through a symbolic link', async () => {
    const s = cliSession({ git: true });
    const elsewhere = join(s.dir, 'elsewhere');
    mkdirSync(elsewhere);
    cpSync(join(fixtures, 'beads', 'issues.jsonl'), join(elsewhere, 'issues.jsonl'));
    mkdirSync(join(s.dir, '.beads'));
    symlinkSync(join(elsewhere, 'issues.jsonl'), join(s.dir, '.beads', 'issues.jsonl'));
    const out = await s.ok(['init', '--yes', '--key', 'GEN']);
    expect(out).not.toContain('clara import');
  });
});
