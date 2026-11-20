/**
 * `clara scan` on a real repository: the TODO and FIXME comments in the files git tracks,
 * proposed, made into tickets with --apply, and never made twice.
 */
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CliSession, cliSession } from '../helpers/cli.js';

function write(s: CliSession, path: string, text: string | Buffer): void {
  const full = join(s.dir, ...path.split('/'));
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, text);
}

/** A repository with a board and a few files committed, one of them holding two comments. */
async function repository(): Promise<CliSession> {
  const s = cliSession({ git: true });
  await s.ok(['init', '--yes', '--key', 'APP']);
  write(
    s,
    'src/app.ts',
    '// TODO: handle the empty case\nexport const a = 1; // FIXME leaks on retry\n',
  );
  write(s, 'README.md', '# TODO list\n\n<!-- TODO: write the intro -->\n');
  write(s, 'assets/logo.bin', Buffer.from([0x00, 0x01, ...Buffer.from('// TODO hidden')]));
  s.git('add', '-A');
  s.git('commit', '-q', '-m', 'code');
  return s;
}

describe('clara scan', { timeout: 120_000 }, () => {
  it('proposes, applies, and finds nothing new the second time', async () => {
    const s = await repository();
    // Not yet added to git: not read.
    write(s, 'src/new.ts', '// TODO: not tracked yet\n');

    const preview = await s.ok(['scan']);
    expect(preview).toContain('3 comments would become tickets in the backlog:');
    expect(preview).toContain('README.md:3');
    expect(preview).toContain('src/app.ts:2');
    expect(preview).not.toContain('new.ts');
    expect(preview).not.toContain('hidden');
    expect(preview).toContain('Skipped 1 binary file.');
    expect(JSON.parse(await s.ok(['list', '--json'])).count).toBe(0);

    const applied = JSON.parse(await s.ok(['scan', '--apply', '--json']));
    expect(
      applied.created.map((c: { ticket: string; type: string }) => [c.ticket, c.type]),
    ).toEqual([
      ['APP-1', 'task'],
      ['APP-2', 'task'],
      ['APP-3', 'bug'],
    ]);
    expect(applied.skipped).toEqual({ binary: 1, large: 0 });
    const shown = JSON.parse(await s.ok(['show', '3', '--json']));
    expect(shown.ticket).toMatchObject({ title: 'Leaks on retry', type: 'bug', status: 'backlog' });
    expect(shown.ticket.origin).toMatch(/^scan:src\/app\.ts#[0-9a-f]{16}$/);
    expect(shown.ticket.body).toContain('`src/app.ts:2`');

    // Lines above a comment move; it keeps its ticket.
    write(s, 'src/app.ts', `// a new first line\n${'// TODO: handle the empty case\n'}`);
    expect(await s.ok(['scan'])).toBe(
      'Every TODO and FIXME comment has a ticket already: 2 comments.\nSkipped 1 binary file.\n',
    );
    const again = JSON.parse(await s.ok(['scan', '--apply', '--json']));
    expect(again.created).toEqual([]);
    expect(JSON.parse(await s.ok(['list', '--json'])).count).toBe(3);
  });

  it('reads only the paths named, and refuses one outside the repository', async () => {
    const s = await repository();
    const some = JSON.parse(await s.ok(['scan', 'src', '--json']));
    expect(some.created.map((c: { path: string }) => c.path)).toEqual(['src/app.ts', 'src/app.ts']);
    const outside = await s.clara(['scan', '../elsewhere', '--json']);
    expect(outside.code).toBe(2);
    expect(JSON.parse(outside.err).error.code).toBe('INVALID_PATH');
  });

  it("never reads the board's folder or follows a link", async () => {
    const s = await repository();
    write(s, '.clara/notes.md', '<!-- TODO in the board -->\n');
    write(s, 'outside/secret.ts', '// TODO: outside\n');
    symlinkSync(join(s.dir, 'outside', 'secret.ts'), join(s.dir, 'src', 'link.ts'));
    s.git('add', '-A', '-f');
    s.git('commit', '-q', '-m', 'more');
    const found = JSON.parse(await s.ok(['scan', '--json']));
    const paths = found.created.map((c: { path: string }) => c.path);
    expect(paths).toContain('outside/secret.ts');
    expect(paths).not.toContain('src/link.ts');
    expect(paths.some((path: string) => path.startsWith('.clara'))).toBe(false);
  });

  it('says what it needs outside a git repository', async () => {
    const s = cliSession();
    await s.ok(['init', '--yes', '--key', 'APP']);
    const result = await s.clara(['scan', '--json']);
    expect(result.code).not.toBe(0);
    expect(JSON.parse(result.err).error.code).toBe('GIT_ERROR');
  });
});
