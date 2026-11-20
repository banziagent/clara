/**
 * Ticket templates (D14): `template.list`, `ticket.create` with `template`, and the project
 * templates `project.init` starts a board from.
 */
import { describe, expect, it } from 'vitest';
import { fixedEnv } from '../../../library/env.js';
import { parseConfig } from '../../../library/format/config.js';
import { parseTemplate } from '../../../library/format/template.js';
import { execute } from '../../../library/ops/engine.js';
import { loadBoard } from '../../../library/ops/load.js';
import { projectInit } from '../../../library/ops/project.js';
import { templateList } from '../../../library/ops/templates.js';
import { ticketCreate } from '../../../library/ops/tickets.js';
import { memoryStorage } from '../../../library/storage/memory.js';
import { PROJECT_TEMPLATE_NAMES, PROJECT_TEMPLATES } from '../../../library/templates/project.js';
import { AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';

const BUG = [
  '---',
  'type: bug',
  'priority: p1',
  'points: 2',
  'labels: [triage]',
  '---',
  '',
  'What goes wrong.',
  '',
  '## Steps to reproduce',
  '',
  'Open the page.',
  '',
  '## Acceptance criteria',
  '',
  '- [ ] It no longer does',
  '',
].join('\n');

async function withTemplates(board: TestBoard, files: Record<string, string>): Promise<void> {
  await board.storage.commit(
    Object.entries(files).map(([path, content]) => ({ type: 'write' as const, path, content })),
    'templates by hand',
  );
}

describe('template.list', () => {
  it('lists the templates by name, with where each is', async () => {
    const board = testBoard();
    await withTemplates(board, {
      'templates/bug.md': BUG,
      'templates/chore.md': 'Tidy something.\n',
    });
    const { value, changed } = await board.run(templateList, AGENT, {});
    expect(changed).toBe(false);
    expect(value.templates).toEqual([
      {
        name: 'bug',
        path: 'templates/bug.md',
        type: 'bug',
        priority: 'p1',
        points: 2,
        labels: ['triage'],
        body: 'What goes wrong.\n\n## Steps to reproduce\n\nOpen the page.\n\n## Acceptance criteria\n\n- [ ] It no longer does',
      },
      { name: 'chore', path: 'templates/chore.md', labels: [], body: 'Tidy something.' },
    ]);
  });

  it('is empty on a board with none', async () => {
    const { value } = await testBoard().run(templateList, PERSON, {});
    expect(value.templates).toEqual([]);
  });

  it('leaves out a file it cannot read, with a warning, and one not named as a template', async () => {
    const board = testBoard();
    await withTemplates(board, {
      'templates/bug.md': BUG,
      'templates/broken.md': '---\nid: GEN-1\nstatus: done\n---\n\nBody.\n',
      'templates/Not A Slug.md': BUG,
      'templates/notes.txt': 'not markdown',
      'templates/nested/deep.md': BUG,
    });
    const { value, warnings } = await board.run(templateList, PERSON, {});
    expect(value.templates.map((template) => template.name)).toEqual(['bug']);
    expect(warnings).toEqual([expect.stringContaining('templates/broken.md cannot be read')]);
  });
});

describe('ticket.create with a template', () => {
  it('starts from the template: its type, priority, points, labels and body', async () => {
    const board = testBoard();
    await withTemplates(board, { 'templates/bug.md': BUG });
    const id = await board.create('Upload fails', { template: 'bug' });
    const ticket = await board.ticket(id);
    expect(ticket).toMatchObject({ type: 'bug', priority: 'p1', points: 2, labels: ['triage'] });
    expect(ticket.body).toBe(parseTemplate(BUG, 'bug').body);
    const created = (await board.events()).at(-1);
    expect(created).toMatchObject({ kind: 'created', ticket: id, data: { template: 'bug' } });
  });

  it('lets what is given win, adds labels and criteria, and keeps the sections', async () => {
    const board = testBoard();
    await withTemplates(board, { 'templates/bug.md': BUG });
    const id = await board.create('Upload fails', {
      template: 'bug',
      type: 'task',
      priority: 'p0',
      points: 5,
      labels: ['upload', 'triage'],
      description: 'Files over 10 MB never finish.',
      criteria: ['Large files upload'],
    });
    const ticket = await board.ticket(id);
    expect(ticket).toMatchObject({
      type: 'task',
      priority: 'p0',
      points: 5,
      labels: ['triage', 'upload'],
    });
    expect(ticket.body).toBe(
      [
        'Files over 10 MB never finish.',
        '',
        '## Steps to reproduce',
        '',
        'Open the page.',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] It no longer does',
        '- [ ] Large files upload',
      ].join('\n'),
    );
  });

  it('without a template, or one that leaves them out, a ticket is a p2 task', async () => {
    const board = testBoard();
    await withTemplates(board, { 'templates/plain.md': 'Just a body.\n' });
    const plain = await board.ticket(await board.create('Plain', { template: 'plain' }));
    expect(plain).toMatchObject({ type: 'task', priority: 'p2', labels: [], body: 'Just a body.' });
    const none = await board.ticket(await board.create('None'));
    expect(none).toMatchObject({ type: 'task', priority: 'p2', body: '' });
  });

  it("puts the ticket under the template's epic, which must be on the board", async () => {
    const board = testBoard();
    const epic = await board.create('Sign-in', { type: 'epic' });
    await withTemplates(board, {
      'templates/signin.md': `---\nepic: ${epic}\n---\n\nPart of sign-in.\n`,
      'templates/lost.md': '---\nepic: GEN-99\n---\n\nPart of nothing.\n',
    });
    const id = await board.create('Email codes', { template: 'signin' });
    expect((await board.ticket(id)).epic).toBe(epic);
    const error = await board.refuse(ticketCreate, PERSON, { title: 'Lost', template: 'lost' });
    expect(error.code).toBe('NOT_FOUND');
  });

  it('names the templates there are when the one asked for is missing', async () => {
    const board = testBoard();
    await withTemplates(board, { 'templates/bug.md': BUG, 'templates/feature.md': 'A feature.\n' });
    const error = await board.refuse(ticketCreate, PERSON, { title: 'X', template: 'bugs' });
    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toBe('There is no ticket template called bugs.');
    expect(error.hint).toBe('Did you mean bug? `clara templates` lists them: bug, feature.');
    expect((await board.board()).tickets.size).toBe(0);
  });

  it('says how to add one when the board has none', async () => {
    const error = await testBoard().refuse(ticketCreate, PERSON, { title: 'X', template: 'bug' });
    expect(error.code).toBe('NOT_FOUND');
    expect(error.hint).toContain('add one as .clara/templates/bug.md');
  });

  it('refuses a name that could reach outside the folder', async () => {
    const board = testBoard();
    await withTemplates(board, { 'templates/bug.md': BUG, 'config.md': BUG });
    for (const template of [
      '../config',
      'bug/../../config',
      '/etc/passwd',
      'bug.md/..',
      '.hidden',
      'CON',
    ]) {
      const error = await board.refuse(ticketCreate, PERSON, { title: 'X', template });
      expect(error.code, template).toBe('INVALID_INPUT');
    }
    expect((await board.board()).tickets.size).toBe(0);
  });

  it('refuses a template that cannot be read, saying which file', async () => {
    const board = testBoard();
    await withTemplates(board, { 'templates/bad.md': '---\nstatus: done\n---\n\nBody.\n' });
    const error = await board.refuse(ticketCreate, PERSON, { title: 'X', template: 'bad' });
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toContain('.clara/templates/bad.md cannot be read');
  });
});

describe('project.init with a template', () => {
  const init = async (template: string) => {
    const storage = memoryStorage();
    const session = { storage, env: fixedEnv(), checkOutput: true };
    const checks = [{ name: 'test', run: 'npm test' }];
    const result = await execute(projectInit, session, PERSON, {
      key: 'HACK',
      name: 'Hack',
      checks,
      setup: ['npm ci'],
      template,
    });
    return { storage, result };
  };

  for (const name of PROJECT_TEMPLATE_NAMES) {
    it(`${name}: writes its settings, ticket templates and views, and leaves the checks alone`, async () => {
      const project = PROJECT_TEMPLATES[name];
      const { storage, result } = await init(name);
      const files = storage.snapshot();
      const config = parseConfig(files['config.json'] ?? '');
      expect(config.wip_limits).toEqual(project.config.wip_limits);
      expect(config.checks).toEqual([{ name: 'test', run: 'npm test', timeout_s: 600 }]);
      expect(config.conductor.setup).toEqual(['npm ci']);
      expect(result.value.templates).toEqual(['bug', 'feature', 'chore']);
      for (const template of project.templates) {
        const file = files[`templates/${template.name}.md`];
        expect(file, template.name).toBeDefined();
        expect(parseTemplate(file ?? '', template.name)).toEqual(template);
      }
      expect(result.value.views).toEqual(project.views.map((view) => view.name));
      const board = await loadBoard(storage);
      expect([...board.views.keys()]).toEqual(project.views.map((view) => view.name));
      expect(board.problems).toEqual([]);
      const created = result.events.find((event) => event.kind === 'board_created');
      expect(created?.data).toMatchObject({ key: 'HACK', template: name });
    });
  }

  it('hackathon: starts with an epic and the stories under it, in order', async () => {
    const { storage, result } = await init('hackathon');
    const board = await loadBoard(storage);
    expect(result.value.tickets).toEqual([
      'HACK-1',
      'HACK-2',
      'HACK-3',
      'HACK-4',
      'HACK-5',
      'HACK-6',
      'HACK-7',
      'HACK-8',
    ]);
    const epic = board.tickets.get('HACK-1');
    expect(epic).toMatchObject({ type: 'epic', title: 'Ship the hackathon build', status: 'todo' });
    const stories = PROJECT_TEMPLATES.hackathon.starter?.stories ?? [];
    stories.forEach((story, index) => {
      const ticket = board.tickets.get(`HACK-${index + 2}`);
      expect(ticket).toMatchObject({
        title: story.title,
        type: story.type,
        priority: story.priority,
        epic: 'HACK-1',
        status: 'todo',
        depends_on: story.depends_on.map((at) => `HACK-${at + 2}`),
      });
      for (const criterion of story.criteria) expect(ticket?.body).toContain(`- [ ] ${criterion}`);
    });
    expect(board.config.stale_after_minutes).toBe(60);
    expect(board.problems).toEqual([]);
  });

  it('web, library and cli start with no tickets', async () => {
    for (const name of ['web', 'library', 'cli']) {
      const { storage, result } = await init(name);
      expect(result.value.tickets).toEqual([]);
      expect((await loadBoard(storage)).tickets.size).toBe(0);
    }
  });

  it('without a template, writes only the settings and the git files', async () => {
    const storage = memoryStorage();
    const result = await execute(projectInit, { storage, env: fixedEnv() }, PERSON, {
      key: 'GEN',
      name: 'Genesis',
    });
    expect(result.value).toMatchObject({ templates: [], views: [], tickets: [] });
    expect(Object.keys(storage.snapshot()).some((path) => path.startsWith('templates/'))).toBe(
      false,
    );
  });

  it('refuses a template it does not know', async () => {
    const error = await execute(
      projectInit,
      { storage: memoryStorage(), env: fixedEnv() },
      PERSON,
      { key: 'GEN', name: 'G', template: 'mobile' },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'INVALID_INPUT' });
  });
});
