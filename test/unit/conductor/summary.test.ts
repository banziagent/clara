/**
 * The one-line summaries of an agent's tool calls: short, relative to the worktree, and with
 * secrets hidden before the cut.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { redact } from '../../../library/conductor/redact.js';
import { oneLine, SUMMARY_CHARS, toolSummary } from '../../../library/conductor/summary.js';

const cwd = join('/', 'work', 'app');
const context = { cwd, mask: (text: string) => redact(text) };
const summary = (name: string, input: unknown) => toolSummary(name, input, context);

describe('tool summaries', () => {
  it.each([
    ['Bash', { command: 'npm test' }, 'Bash: npm test'],
    ['Bash', { command: 'npm ci\nnpm test' }, 'Bash: npm ci …'],
    ['PowerShell', { command: 'Get-ChildItem' }, 'PowerShell: Get-ChildItem'],
    ['Bash', { description: 'no command' }, 'Bash'],
    [
      'Read',
      { file_path: join(cwd, 'library', 'auth', 'session.ts') },
      'Read library/auth/session.ts',
    ],
    ['Edit', { file_path: 'relative/as-given.ts' }, 'Edit relative/as-given.ts'],
    ['Write', { file_path: join('/', 'etc', 'hosts') }, `Write ${join('/', 'etc', 'hosts')}`],
    ['Write', { file_path: cwd }, `Write ${cwd}`],
    ['MultiEdit', {}, 'MultiEdit'],
    ['NotebookEdit', { notebook_path: join(cwd, 'a.ipynb') }, 'NotebookEdit a.ipynb'],
    ['Glob', { pattern: '**/*.ts' }, 'Glob **/*.ts'],
    [
      'Grep',
      { pattern: 'refreshToken', path: join(cwd, 'library') },
      'Grep refreshToken in library',
    ],
    ['Grep', { path: cwd }, 'Grep'],
    ['WebFetch', { url: 'https://example.com/docs' }, 'WebFetch https://example.com/docs'],
    ['WebFetch', {}, 'WebFetch'],
    ['WebSearch', { query: 'zod 4 json schema' }, 'WebSearch zod 4 json schema'],
    ['WebSearch', { query: '  ' }, 'WebSearch'],
    ['Task', { description: 'Find the callers' }, 'Task: Find the callers'],
    ['Agent', {}, 'Agent'],
    ['TodoWrite', { todos: [] }, 'TodoWrite'],
    ['mcp__clara__clara_checkpoint', { id: 'CLA-12', note: 'x' }, 'clara_checkpoint CLA-12'],
    ['mcp__clara__clara_block', { ticket: 'CLA-3' }, 'clara_block CLA-3'],
    ['mcp__clara__clara_next', {}, 'clara_next'],
    ['mcp__github__create_issue', { title: 'x' }, 'github: create_issue'],
    ['Read', null, 'Read'],
    ['Read', 'not an object', 'Read'],
  ])('%s %j reads "%s"', (name, input, expected) => {
    expect(summary(name, input)).toBe(expected);
  });

  it('hides a secret before cutting, so half a token is never shown', () => {
    const token = `ghp_${'a'.repeat(36)}`;
    const command = `curl -H "Authorization: token ${token}" ${'x'.repeat(SUMMARY_CHARS - 50)}`;
    const line = summary('Bash', { command });
    expect(line).not.toContain('ghp_');
    expect(line).toContain('[hidden]');
    expect(line.length).toBeLessThanOrEqual(SUMMARY_CHARS);
  });
});

describe('one line', () => {
  it('folds space and cuts long text with an ellipsis', () => {
    expect(oneLine('  a\n\tb  ')).toBe('a b');
    expect(oneLine('abcdef', 4)).toBe('abc…');
    expect(oneLine('ab   cdef', 4)).toBe('ab…');
    expect(oneLine('abcd', 4)).toBe('abcd');
  });
});
