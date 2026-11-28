/**
 * Templates from the command line (SPEC D14): `clara init --template` for each kind of project,
 * `clara templates`, and `clara add --template` with a flag that overrides the template. Each
 * test runs the CLI several times, `clara init` among them, so it has longer than one command.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROJECT_TEMPLATE_NAMES, PROJECT_TEMPLATES } from '../../library/templates/project.js';
import { cliSession } from '../helpers/cli.js';

describe('clara init --template', { timeout: 60_000 }, () => {
  for (const name of PROJECT_TEMPLATE_NAMES) {
    it(`${name}: writes the ticket templates and settings, and says so`, async () => {
      const s = cliSession({ git: true });
      const out = await s.ok(['init', '--template', name, '--yes', '--key', 'APP']);
      expect(s.asked).toEqual([]);
      expect(out).toMatch(new RegExp(`Template\\s+${name}, with work-in-progress limits`));
      expect(out).toMatch(/Ticket templates\s+bug, feature, chore, in \.clara\/templates/);
      const config = JSON.parse(s.file('config.json')) as {
        wip_limits: Record<string, number>;
        checks: unknown[];
      };
      expect(config.wip_limits).toEqual(PROJECT_TEMPLATES[name].config.wip_limits);
      expect(config.checks).toEqual([]);
      for (const template of ['bug', 'feature', 'chore']) {
        expect(s.file(`templates/${template}.md`)).toMatch(/^---\ntype: /);
      }
      const listed = JSON.parse(await s.ok(['templates', '--json'])) as {
        templates: { name: string }[];
      };
      expect(listed.templates.map((template) => template.name)).toEqual([
        'bug',
        'chore',
        'feature',
      ]);
      expect(await s.ok(['doctor'])).not.toMatch(/templates\//);
    });
  }

  it('hackathon: starts the board with the epic and its stories', async () => {
    const s = cliSession({ git: true });
    const out = await s.ok(['init', '--template', 'hackathon', '--yes', '--key', 'HACK']);
    expect(out).toMatch(/Tickets\s+8, HACK-1 to HACK-8/);
    expect(out).toContain('clara list epic:HACK-1');
    expect(out).toMatch(/Next\n {2}clara serve --open/);
    const list = await s.ok(['list', 'epic:HACK-1', '--json']);
    expect((JSON.parse(list) as { tickets: unknown[] }).tickets).toHaveLength(7);
  });

  it('refuses a template it does not know, and writes nothing', async () => {
    const s = cliSession({ git: true });
    const result = await s.clara(['init', '--template', 'mobile', '--yes']);
    expect(result.code).not.toBe(0);
    expect(result.err).toMatch(/web, library, cli/);
    expect(existsSync(join(s.dir, '.clara', 'config.json'))).toBe(false);
  });

  it('without --template, writes no templates', async () => {
    const s = cliSession({ git: true });
    const out = await s.ok(['init', '--yes']);
    expect(out).not.toContain('Ticket templates');
    expect(existsSync(join(s.dir, '.clara', 'templates'))).toBe(false);
  });
});

describe('clara add --template', { timeout: 60_000 }, () => {
  it('starts the ticket from the template, and a flag given wins', async () => {
    const s = cliSession({ git: true });
    await s.ok(['init', '--template', 'web', '--yes', '--key', 'WEB']);
    await s.ok(['add', 'Upload fails on large files', '--template', 'bug', '-p', 'p0']);
    const ticket = s.file('tickets/WEB-1.md');
    expect(ticket).toContain('type: bug');
    expect(ticket).toContain('priority: p0');
    expect(ticket).toContain('## Steps to reproduce');
    expect(ticket).toContain('- [ ] A test covers the case');
  });

  it('says which templates there are when the name is wrong', async () => {
    const s = cliSession({ git: true });
    await s.ok(['init', '--template', 'cli', '--yes', '--key', 'CLI']);
    const result = await s.clara(['add', 'Crash', '--template', 'bgu']);
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('There is no ticket template called bgu.');
    expect(result.err).toContain('Did you mean bug?');
    expect(existsSync(join(s.dir, '.clara', 'tickets', 'CLI-1.md'))).toBe(false);
  });

  it('refuses a name that would reach outside the templates folder', async () => {
    const s = cliSession({ git: true });
    await s.ok(['init', '--yes', '--key', 'GEN']);
    const result = await s.clara(['add', 'Sneaky', '--template', '../config']);
    expect(result.code).not.toBe(0);
    expect(existsSync(join(s.dir, '.clara', 'tickets', 'GEN-1.md'))).toBe(false);
  });
});

describe('clara templates', { timeout: 60_000 }, () => {
  it('says there are none, and how to add one', async () => {
    const s = cliSession({ git: true });
    await s.ok(['init', '--yes']);
    const out = await s.ok(['templates']);
    expect(out).toContain('There are no ticket templates.');
    expect(out).toContain('.clara/templates/bug.md');
  });

  it('lists a template written by hand', async () => {
    const s = cliSession({ git: true });
    await s.ok(['init', '--yes']);
    mkdirSync(join(s.dir, '.clara', 'templates'));
    writeFileSync(
      join(s.dir, '.clara', 'templates', 'spike.md'),
      '---\ntype: spike\npriority: p3\nlabels: [research]\n---\n\nWhat we want to learn.\n',
    );
    const out = await s.ok(['templates']);
    expect(out).toMatch(/spike\s+spike p3\s+research\s+\.clara\/templates\/spike\.md/);
    expect(out).toContain('clara add "Title" --template spike');
  });
});
