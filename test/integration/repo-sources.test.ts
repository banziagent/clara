/**
 * The repository's documents and files, read for the brain (D-170) and held to the repository
 * (D15): nothing outside it is read, through a pattern, a path or a link, and a vast repository
 * costs a bounded walk.
 */
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { globPattern, repoPathOk, repoSources, SOURCE_BYTES } from '../../library/git/sources.js';
import { tempDir } from '../helpers/tmp.js';

function put(root: string, path: string, text: string): void {
  const full = join(root, ...path.split('/'));
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, text);
}

function repository() {
  const outside = tempDir('clara-outside-');
  put(outside, 'secret.md', '# Secret\n');
  put(outside, 'notes/key.md', '# Key\n');
  const root = tempDir('clara-sources-');
  put(root, 'README.md', '# Readme\n');
  put(root, 'docs/SPEC.md', '# Spec\n');
  put(root, 'docs/deep/more.md', '# More\n');
  put(root, 'docs/big.md', `# Big\n${'x'.repeat(SOURCE_BYTES)}`);
  put(root, 'node_modules/pkg/README.md', '# Dependency\n');
  put(root, '.github/notes.md', '# Hidden\n');
  put(root, '.clara/Home.md', '# Board\n');
  put(root, 'cli/run.ts', 'export {};\n');
  symlinkSync(join(outside, 'secret.md'), join(root, 'docs', 'linked.md'));
  symlinkSync(join(outside, 'notes'), join(root, 'docs', 'away'));
  return { root, outside };
}

describe('repoSources (D-170, D15)', () => {
  it('reads the documents the patterns match, and nothing hidden, linked, too big or a dependency', async () => {
    const { root } = repository();
    const read = await repoSources(root, join(root, '.clara')).documents([
      'README.md',
      'docs/**/*.md',
      '**/*.md',
    ]);
    expect(read.files.map((file) => file.path)).toEqual([
      'README.md',
      'docs/SPEC.md',
      'docs/deep/more.md',
    ]);
    expect(read.files[0]?.content).toBe('# Readme\n');
    // Too big: skipped and counted. Links are never followed, so not counted either.
    expect(read.skipped).toBe(1);
  });

  it('refuses a pattern that climbs out or starts at the root of the disk', async () => {
    const { root } = repository();
    const sources = repoSources(root);
    for (const glob of [
      '../**/*.md',
      '/etc/*.md',
      'docs/../../*.md',
      'docs\\..\\x.md',
      'docs//x.md',
    ]) {
      expect((await sources.documents([glob])).files).toEqual([]);
    }
  });

  it('says which named paths are plain files inside, never one outside, hidden or linked', async () => {
    const { root, outside } = repository();
    const found = await repoSources(root).existing([
      'cli/run.ts',
      'docs/SPEC.md',
      'cli/missing.ts',
      '../secret.md',
      `${outside}/secret.md`,
      'docs/linked.md',
      'docs/away/key.md',
      '.clara/Home.md',
      'node_modules/pkg/README.md',
      'docs',
    ]);
    expect([...found].sort()).toEqual(['cli/run.ts', 'docs/SPEC.md']);
  });

  it('knows where the board sits, and that a board kept elsewhere is not inside', () => {
    const { root, outside } = repository();
    expect(repoSources(root, join(root, '.clara')).board).toBe('.clara');
    expect(repoSources(root, outside).board).toBeUndefined();
  });

  it('turns a pattern into a match on whole names', () => {
    expect(globPattern('docs/**/*.md').test('docs/a/b/c.md')).toBe(true);
    expect(globPattern('docs/**/*.md').test('docs/c.md')).toBe(true);
    expect(globPattern('docs/*.md').test('docs/a/c.md')).toBe(false);
    expect(globPattern('README.md').test('READMEXmd')).toBe(false);
    expect(repoPathOk('a/b.ts')).toBe(true);
    for (const bad of ['', '/a', 'a/../b', 'a\\b', '.git/config', 'a//b', 'dist/x.js']) {
      expect(repoPathOk(bad)).toBe(false);
    }
  });
});
