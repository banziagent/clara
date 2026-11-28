import { describe, expect, it } from 'vitest';
import {
  bareNotePath,
  TEMPLATES,
  templatePath,
  templateText,
} from '../../../web/views/brain/templates.js';

describe('brain templates', () => {
  it('files each kind in its own folder, a meeting under its day', () => {
    const day = '2026-11-27';
    expect(templatePath('note', 'Ideas for later', day)).toBe('notes/ideas-for-later.md');
    expect(templatePath('meeting', 'Sprint 2 planning', day)).toBe(
      'meetings/2026-11-27-sprint-2-planning.md',
    );
    expect(templatePath('decision', 'Use SQLite', day)).toBe('docs/decisions/use-sqlite.md');
    expect(templatePath('person', 'Ada Lovelace', day)).toBe('people/ada-lovelace.md');
    expect(templatePath('phase', 'Phase 1: sign-in', day)).toBe('phases/phase-1-sign-in.md');
    expect(templatePath('note', '  ?! ', day)).toBeUndefined();
  });

  it('never makes a path that climbs out of its folder', () => {
    expect(templatePath('note', '../../etc/passwd', '2026-11-27')).toBe('notes/etc-passwd.md');
  });

  it('starts each kind with its heading and its sections', () => {
    for (const { kind } of TEMPLATES) {
      expect(templateText(kind, 'Sign-in', '2026-11-27')).toContain('# Sign-in\n');
    }
    const meeting = templateText('meeting', 'Retro "two"', '2026-11-27');
    expect(meeting).toMatch(/^---\ntitle: "Retro \\"two\\""\ntype: meeting\ndate: 2026-11-27\n/);
    expect(meeting).toContain('## Decided');
    expect(templateText('note', 'Plain', '2026-11-27')).toBe('# Plain\n\n');
  });

  it('shows a path to rename without its .md', () => {
    expect(bareNotePath('people/ada.md')).toBe('people/ada');
    expect(bareNotePath('notes/a.MD')).toBe('notes/a');
  });
});
