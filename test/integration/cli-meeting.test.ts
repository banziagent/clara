/**
 * `clara meeting` files what a meeting said in the brain (D-171), from a file, standard input
 * or --text, and `clara brain capture` does the same for a chat or the day.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

describe('clara meeting', () => {
  it('files a meeting from a file and adds to it from standard input', async () => {
    const s = cliSession({ git: true });
    const home = tempDir('clara-meeting-');
    const env = { CLARA_HOME: home };
    await s.ok(['init', '--yes', '--key', 'MET'], { env });
    await s.ok(['add', 'Add email sign-in'], { env });
    writeFileSync(join(home, 'notes.md'), 'We commit to sign-in.\n');

    const args = ['meeting', 'Sprint 2 planning', '--type', 'planning', '--with', 'ana,raj'];
    const first = await s.clara(
      [...args, '--tickets', '1', '--from', join(home, 'notes.md'), '--date', '2026-11-27'],
      { env },
    );
    expect(first.code, first.err).toBe(0);
    expect(first.out).toContain('Wrote .clara/meetings/2026-11-27-sprint-2-planning.md.');
    const note = s.file('meetings/2026-11-27-sprint-2-planning.md');
    expect(note).toContain('meeting: planning');
    expect(note).toContain('With [[people/ana|ana]], [[people/raj|raj]].');
    expect(note).toContain('About [[MET-1]].');

    const more = await s.clara([...args, '--from', '-', '--date', '2026-11-27'], {
      env,
      stdin: 'Billing waits a sprint.\n',
    });
    expect(more.code, more.err).toBe(0);
    expect(more.out).toContain('Added to .clara/meetings/2026-11-27-sprint-2-planning.md.');
    expect(s.file('meetings/2026-11-27-sprint-2-planning.md')).toContain('Billing waits a sprint.');

    const day = await s.clara(['brain', 'capture', 'daily', '--text', 'Shipped sign-in.'], { env });
    expect(day.code, day.err).toBe(0);
  });
});

describe('clara standup --save', () => {
  it('writes the standup into the daily note, each ticket a link', async () => {
    const s = cliSession({ git: true });
    const env = { CLARA_HOME: tempDir('clara-standup-') };
    await s.ok(['init', '--yes', '--key', 'STU'], { env });
    await s.ok(['add', 'Add email sign-in'], { env });
    await s.ok(['move', '1', 'in_progress'], { env });
    const saved = await s.clara(['standup', '--save'], { env });
    expect(saved.code, saved.err).toBe(0);
    const path = /Wrote \.clara\/(daily\/\d{4}-\d{2}-\d{2}\.md)\./.exec(saved.out)?.[1];
    expect(path).toBeDefined();
    const note = s.file(path as string);
    expect(note).toContain('## Standup, the last 24h');
    expect(note).toContain('### In progress\n\n- [[STU-1]] Add email sign-in');
  });
});
