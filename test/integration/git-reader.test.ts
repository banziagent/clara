/**
 * Reading what a ticket's branch changes from a real git checkout, for the review room (D9,
 * D-115): the files and lines since the branch left the base, the diff cut at a line's end,
 * nothing when a branch is not here, and no diff program from the repository's config ever run.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitRepoReader } from '../../library/git/reader.js';
import { DIFF_CHARS } from '../../library/model/changes.js';
import { tempDir } from '../helpers/tmp.js';

/** A checkout whose `feature` branch adds and edits files, while `main` moved on without it. */
function checkout(): { root: string; git: (...args: string[]) => string } {
  const root = tempDir('clara-reader-');
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Ada Lovelace');
  git('config', 'user.email', 'ada@example.com');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, 'README.md'), '# app\n\nSigns people in.\n');
  git('add', '.');
  git('commit', '-q', '-m', 'readme');

  git('switch', '-q', '-c', 'feature');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'link.ts'), 'export const TTL_MINUTES = 15;\nexport {};\n');
  writeFileSync(join(root, 'README.md'), '# app\n\nSigns people in with a link.\n');
  writeFileSync(join(root, 'café notes.md'), 'Ask about the expiry.\n');
  writeFileSync(join(root, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]));
  git('add', '.');
  git('commit', '-q', '-m', 'sign in with a link');

  // The base moves on: what it gained is not the branch's change.
  git('switch', '-q', 'main');
  writeFileSync(join(root, 'LICENSE'), 'MIT\n');
  git('add', '.');
  git('commit', '-q', '-m', 'license');
  return { root, git };
}

describe('gitRepoReader', () => {
  it('reads the files and the diff the branch makes since it left the base', async () => {
    const { root } = checkout();
    const changes = await gitRepoReader(root).changes('main', 'feature', DIFF_CHARS);
    expect(changes?.base).toBe('main');
    expect(changes?.branch).toBe('feature');
    expect(changes?.files).toEqual(
      expect.arrayContaining([
        { path: 'README.md', added: 1, removed: 1 },
        { path: 'café notes.md', added: 1, removed: 0 },
        // A binary file has no lines to count.
        { path: 'logo.png', added: 0, removed: 0 },
        { path: 'src/link.ts', added: 2, removed: 0 },
      ]),
    );
    expect(changes?.files).toHaveLength(4);
    expect(changes?.diff.cut).toBe(false);
    expect(changes?.diff.text).toContain('+export const TTL_MINUTES = 15;');
    expect(changes?.diff.text).toContain('-Signs people in.');
    expect(changes?.diff.text).not.toContain('LICENSE');
  });

  it('cuts a long diff at the end of a line, and says so', async () => {
    const { root } = checkout();
    const changes = await gitRepoReader(root).changes('main', 'feature', 200);
    expect(changes?.diff.cut).toBe(true);
    expect(changes?.diff.text.length).toBeLessThanOrEqual(200);
    expect(changes?.diff.text.endsWith('\n')).toBe(true);
    // The list of files is whole however much of the diff is shown.
    expect(changes?.files).toHaveLength(4);
  });

  it('reads nothing when the branch or the base is not here, or there is no repository', async () => {
    const { root } = checkout();
    const reader = gitRepoReader(root);
    expect(await reader.changes('main', 'gone', DIFF_CHARS)).toBeUndefined();
    expect(await reader.changes('trunk', 'feature', DIFF_CHARS)).toBeUndefined();
    expect(await gitRepoReader(tempDir('clara-no-repo-')).changes('main', 'feature', 10)).toBe(
      undefined,
    );
  });

  it('never runs a diff program the repository’s config names', async () => {
    const { root, git } = checkout();
    const marker = join(tempDir('clara-marker-'), 'ran').replace(/\\/g, '/');
    // A text conversion for Markdown, and an external diff for everything.
    git('config', 'diff.notes.textconv', `touch "${marker}" && cat`);
    git('config', 'diff.external', `sh -c 'touch "${marker}"' --`);
    writeFileSync(join(root, '.git', 'info', 'attributes'), '*.md diff=notes\n');

    const changes = await gitRepoReader(root).changes('main', 'feature', DIFF_CHARS);
    expect(changes?.diff.text).toContain('+Signs people in with a link.');
    expect(existsSync(marker)).toBe(false);

    // As a check of the setup: a plain `git diff` here does run them.
    git('diff', 'main...feature');
    expect(existsSync(marker)).toBe(true);
  });
});
