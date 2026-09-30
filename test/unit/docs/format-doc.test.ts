/**
 * `docs/FORMAT.md` describes every file of a board. This test holds it to the code: every
 * event kind and every key Clara writes must be named on the page, in backticks, so a new
 * field cannot ship undocumented.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AGENT_KEYS,
  CONFIG_KEYS,
  CONFIG_SECTION_KEYS,
  RELEASE_KEYS,
  SPRINT_KEYS,
  TICKET_KEYS,
  VIEW_KEYS,
} from '../../../library/model/schemas.js';
import { EVENT_KINDS } from '../../../library/model/types.js';

const page = readFileSync(new URL('../../../docs/FORMAT.md', import.meta.url), 'utf8');
const missing = (names: readonly string[]): string[] =>
  names.filter((name) => !page.includes(`\`${name}\``));

describe('docs/FORMAT.md', () => {
  const lists: [string, readonly string[]][] = [
    ['event kinds', EVENT_KINDS],
    ['ticket keys', TICKET_KEYS],
    ['config keys', CONFIG_KEYS],
    ['sprint keys', SPRINT_KEYS],
    ['release keys', RELEASE_KEYS],
    ['agent profile keys', AGENT_KEYS],
    ['saved view keys', VIEW_KEYS],
    ...Object.entries(CONFIG_SECTION_KEYS).map(([section, keys]): [string, readonly string[]] => [
      `config ${section} keys`,
      keys,
    ]),
  ];

  it.each(lists)('names every one of the %s', (_what, names) => {
    expect(missing(names)).toEqual([]);
  });

  it('names every top-level path of the folder', () => {
    for (const path of [
      'config.json',
      'tickets/',
      'archive/',
      'sprints/',
      'releases/',
      'agents/',
      'views/',
      'activity/',
      '.gitignore',
      '.gitattributes',
      '.local/',
    ]) {
      expect(page).toContain(path);
    }
  });
});
