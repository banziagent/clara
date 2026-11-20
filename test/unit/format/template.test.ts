import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import { parseTemplate, serializeTemplate } from '../../../library/format/template.js';
import type { TicketTemplate } from '../../../library/model/types.js';
import { PROJECT_TEMPLATES } from '../../../library/templates/project.js';

function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error('expected a ClaraError');
}

const BUG = [
  '---',
  'type: bug',
  'priority: p1',
  'points: 2',
  'labels: [triage, web]',
  'epic: GEN-1',
  'release: v0.2.0',
  'owner_team: payments',
  '---',
  '',
  'What goes wrong.',
  '',
  '## Acceptance criteria',
  '',
  '- [ ] It no longer does',
  '',
].join('\n');

describe('ticket template files', () => {
  it('reads every field a template can set, and keeps keys it does not know', () => {
    expect(parseTemplate(BUG, 'bug')).toEqual({
      name: 'bug',
      type: 'bug',
      priority: 'p1',
      points: 2,
      labels: ['triage', 'web'],
      epic: 'GEN-1',
      release: 'v0.2.0',
      body: 'What goes wrong.\n\n## Acceptance criteria\n\n- [ ] It no longer does',
      extra: { owner_team: 'payments' },
    });
  });

  it('writes back what it read, byte for byte', () => {
    expect(serializeTemplate(parseTemplate(BUG, 'bug'))).toBe(BUG);
  });

  it('round-trips every ticket template the project templates write', () => {
    for (const project of Object.values(PROJECT_TEMPLATES)) {
      for (const template of project.templates) {
        const text = serializeTemplate(template);
        expect(parseTemplate(text, template.name)).toEqual(template);
        expect(serializeTemplate(parseTemplate(text, template.name))).toBe(text);
      }
    }
  });

  it('leaves out what is unset, and an empty list of labels', () => {
    const template: TicketTemplate = { name: 'note', labels: [], body: 'Just a body.' };
    const text = serializeTemplate(template);
    expect(text).not.toContain('labels');
    expect(parseTemplate(text, 'note')).toEqual(template);
  });

  it('reads a file with no front matter as a body and nothing else', () => {
    expect(parseTemplate('﻿What to write.\r\n\r\n## Notes\r\n', 'plain')).toEqual({
      name: 'plain',
      labels: [],
      body: 'What to write.\n\n## Notes',
    });
  });

  it('reads a label given twice once', () => {
    const text = '---\nlabels: [web, web, api]\n---\n\nBody.\n';
    expect(parseTemplate(text, 'twice').labels).toEqual(['web', 'api']);
  });

  it('refuses the keys only one ticket can have, naming them', () => {
    const error = caught(() =>
      parseTemplate('---\ntype: bug\nid: GEN-4\nstatus: done\n---\n\nBody.\n', 'bad'),
    );
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toContain('id, status');
    expect(error.hint).toContain('type, priority, points, labels, epic, release');
  });

  it('refuses a field with the wrong value, as on a ticket', () => {
    const error = caught(() => parseTemplate('---\npriority: urgent\n---\n\nBody.\n', 'bad'));
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toContain('priority');
  });
});
