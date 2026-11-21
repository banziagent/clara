/**
 * `clara export --format`: the tickets a query finds as JSON, CSV or Markdown, printed or
 * written to a file in the repository, and the refusals around it.
 */
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

async function board(): Promise<CliSession> {
  const s = cliSession();
  await s.ok(['init', '--yes', '--key', 'APP', '--name', 'Ledger']);
  await s.ok(['add', 'Send sign-in links', '--points', '3', '-l', 'auth', '-l', 'email']);
  await s.ok(['add', '=HYPERLINK("http://evil","click")', '--type', 'bug']);
  await s.ok(['add', 'Ping @ada about *this* | that', '--status', 'backlog']);
  return s;
}

function refusal(result: { code: number; err: string }): { code: string; message: string } {
  expect(result.code).toBe(2);
  return JSON.parse(result.err).error;
}

describe('clara export --format', { timeout: 120_000 }, () => {
  it('prints the tickets as JSON, the same as clara list gives them', async () => {
    const s = await board();
    const exported = JSON.parse(await s.ok(['export', '--format', 'json']));
    const listed = JSON.parse(await s.ok(['list', '--json'])).tickets;
    expect(exported).toEqual(listed);
    expect(exported).toHaveLength(3);
  });

  it('prints CSV with a header, and a formula written as text', async () => {
    const s = await board();
    const lines = (await s.ok(['export', '--format', 'csv'])).split('\r\n');
    expect(lines[0]).toBe(
      'id,title,status,type,priority,assignee,points,labels,sprint,epic,due,created,updated',
    );
    expect(lines.find((line) => line.startsWith('APP-1,'))).toMatch(
      /^APP-1,Send sign-in links,todo,task,p2,,3,auth;email,,,,/,
    );
    expect(lines.find((line) => line.startsWith('APP-2,'))).toContain(
      `"'=HYPERLINK(""http://evil"",""click"")",todo,bug`,
    );
    expect(lines.at(-1)).toBe('');
  });

  it('prints a Markdown report with a section per status, its text escaped', async () => {
    const s = await board();
    const md = await s.ok(['export', '--format', 'md']);
    expect(md).toMatch(/^# Ledger: tickets\n\n3 tickets, as the board stood at /);
    expect(md.indexOf('## Backlog (1)')).toBeLessThan(md.indexOf('## To do (2)'));
    expect(md).toContain('| APP-3 | Ping @​ada about \\*this\\* \\| that | task |');
  });

  it('prints to a terminal through its filter, and to a pipe as the file is', async () => {
    const s = await board();
    // U+009B is the one-character form of ESC [, which some terminals obey.
    await s.ok(['add', 'Clear \u009b2J the screen']);
    const piped = await s.ok(['export', '--format', 'csv']);
    expect(piped).toContain('Clear \u009b2J the screen');
    const csv = (await s.clara(['export', '--format', 'csv'], { tty: true })).out;
    expect(csv).not.toContain('\u009b');
    expect(csv).toContain('Clear ');
    expect(csv.split('\r\n')[0]).toBe(
      'id,title,status,type,priority,assignee,points,labels,sprint,epic,due,created,updated',
    );
    const json = (await s.clara(['export', '--format', 'json'], { tty: true })).out;
    expect(json).not.toContain('\u009b');
    expect(JSON.parse(json).find((t: { id: string }) => t.id === 'APP-4').title).toBe(
      'Clear \u009b2J the screen',
    );
    const md = (await s.clara(['export', '--format', 'md'], { tty: true })).out;
    expect(md).not.toContain('\u009b');
    expect(await s.ok(['export', '--format', 'md'])).toContain('| APP-4 | Clear  2J the screen |');
  });

  it('takes the query clara list takes, and archived tickets on request', async () => {
    const s = await board();
    const bugs = JSON.parse(await s.ok(['export', '--format', 'json', 'type:bug']));
    expect(bugs.map((t: { id: string }) => t.id)).toEqual(['APP-2']);
    await s.ok(['archive', '1']);
    const live = JSON.parse(await s.ok(['export', '--format', 'json']));
    expect(live.map((t: { id: string }) => t.id).sort()).toEqual(['APP-2', 'APP-3']);
    const all = JSON.parse(await s.ok(['export', '--format', 'json', '--archived']));
    expect(all.map((t: { id: string }) => t.id).sort()).toEqual(['APP-1', 'APP-2', 'APP-3']);
  });

  it('writes the file --out names inside the repository', async () => {
    const s = await board();
    expect(await s.ok(['export', '--format', 'csv', '--out', 'reports/tickets.csv'])).toBe(
      'Wrote 3 tickets to reports/tickets.csv as CSV.\n',
    );
    const csv = readFileSync(join(s.dir, 'reports', 'tickets.csv'), 'utf8');
    expect(csv.split('\r\n')).toHaveLength(5);
    const json = JSON.parse(await s.ok(['export', '--format', 'md', '--out', 'r.md', '--json']));
    expect(json).toEqual({ file: join(s.dir, 'r.md'), format: 'md', tickets: 3 });
    expect(readFileSync(join(s.dir, 'r.md'), 'utf8')).toContain('# Ledger: tickets');
  });

  it('refuses --static with --format, and asks for one of them', async () => {
    const s = await board();
    const both = refusal(await s.clara(['export', '--static', '--format', 'csv', '--json']));
    expect(both.code).toBe('INVALID_INPUT');
    expect(both.message).toContain('--static or --format, not both');
    const neither = refusal(await s.clara(['export', '--json']));
    expect(neither.code).toBe('INVALID_INPUT');
    expect(refusal(await s.clara(['export', '--format', 'xml', '--json'])).code).toBe(
      'INVALID_INPUT',
    );
    const query = refusal(
      await s.clara(['export', '--static', '--out', 'site', 'type:bug', '--json']),
    );
    expect(query.message).toContain('takes no query');
  });

  it('refuses a file outside the repository, in .git or .clara, or through a link', async () => {
    const s = await board();
    const elsewhere = tempDir('clara-export-');
    mkdirSync(join(s.dir, '.git'));
    symlinkSync(elsewhere, join(s.dir, 'away'));
    for (const out of [
      '../tickets.csv',
      join(elsewhere, 't.csv'),
      '.git/t.csv',
      '.clara/t.csv',
      'away/t.csv',
      '.',
    ]) {
      const refused = refusal(await s.clara(['export', '--format', 'csv', '--out', out, '--json']));
      expect(refused.code, out).toBe('INVALID_PATH');
    }
  });
});
