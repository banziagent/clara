/** The review room's diff: split into files and lines, as text, whatever git wrote. */
import { describe, expect, it } from 'vitest';
import { splitDiff } from '../../../web/lib/diff.js';

const lines = (...text: string[]) => `${text.join('\n')}\n`;

describe('splitDiff', () => {
  it('splits a diff into its files, counting what each adds and removes', () => {
    const files = splitDiff(
      lines(
        'diff --git a/library/pay/refund.ts b/library/pay/refund.ts',
        'index 3f2a1b0..9c4d2e1 100644',
        '--- a/library/pay/refund.ts',
        '+++ b/library/pay/refund.ts',
        '@@ -12,4 +12,5 @@ export function refund(order: Order) {',
        '   const paid = order.total;',
        '-  return paid;',
        '+  if (order.refunded) return 0;',
        '+  return paid - order.fees;',
        ' }',
        'diff --git a/test/refund.test.ts b/test/refund.test.ts',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/test/refund.test.ts',
        '@@ -0,0 +1 @@',
        "+it('refunds once', () => {});",
      ),
    );
    expect(files.map(({ path, added, removed }) => ({ path, added, removed }))).toEqual([
      { path: 'library/pay/refund.ts', added: 2, removed: 1 },
      { path: 'test/refund.test.ts', added: 1, removed: 0 },
    ]);
    expect(files[0]?.lines.map((line) => line.sign)).toEqual([
      'hunk',
      'context',
      'remove',
      'add',
      'add',
      'context',
    ]);
    expect(files[0]?.lines[2]).toEqual({ sign: 'remove', text: '  return paid;' });
    expect(files[1]?.lines[0]).toEqual({ sign: 'note', text: 'Added' });
  });

  it('keeps the header lines out of the counts, and lines that look like headers in them', () => {
    const [file] = splitDiff(
      lines(
        'diff --git a/notes.md b/notes.md',
        '--- a/notes.md',
        '+++ b/notes.md',
        '@@ -1,2 +1,2 @@',
        '---- a heading rule that was removed',
        '++++ one that was added',
      ),
    );
    expect(file).toMatchObject({ added: 1, removed: 1 });
    expect(file?.lines.slice(1)).toEqual([
      { sign: 'remove', text: '--- a heading rule that was removed' },
      { sign: 'add', text: '+++ one that was added' },
    ]);
  });

  it('says a file was deleted, and names it by the path it had', () => {
    const [file] = splitDiff(
      lines(
        'diff --git a/old/legacy.ts b/old/legacy.ts',
        'deleted file mode 100644',
        '--- a/old/legacy.ts',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-export const legacy = true;',
      ),
    );
    expect(file?.path).toBe('old/legacy.ts');
    expect(file?.lines[0]).toEqual({ sign: 'note', text: 'Deleted' });
    expect(file).toMatchObject({ added: 0, removed: 1 });
  });

  it('keeps where a renamed file came from', () => {
    const [file] = splitDiff(
      lines(
        'diff --git a/web/old-name.ts b/web/new-name.ts',
        'similarity index 100%',
        'rename from web/old-name.ts',
        'rename to web/new-name.ts',
      ),
    );
    expect(file).toMatchObject({ path: 'web/new-name.ts', from: 'web/old-name.ts' });
    expect(file?.lines).toEqual([]);
  });

  it('marks a binary file, which has no lines to show', () => {
    const [file] = splitDiff(
      lines(
        'diff --git a/docs/logo.png b/docs/logo.png',
        'index 1111111..2222222 100644',
        'Binary files a/docs/logo.png and b/docs/logo.png differ',
      ),
    );
    expect(file?.binary).toBe(true);
    expect(file?.lines).toEqual([{ sign: 'note', text: 'A binary file: no lines to show.' }]);
  });

  it('reads a path git quoted, with its bytes in octal', () => {
    const [file] = splitDiff(
      lines(
        'diff --git "a/docs/caf\\303\\251 notes.md" "b/docs/caf\\303\\251 notes.md"',
        '@@ -1 +1 @@',
        '-old',
        '+new',
      ),
    );
    expect(file?.path).toBe('docs/café notes.md');
    expect(file?.from).toBeUndefined();
  });

  it('reads a path with spaces git left unquoted', () => {
    const [file] = splitDiff(lines('diff --git a/my notes.md b/my notes.md', '@@ -1 +1 @@'));
    expect(file?.path).toBe('my notes.md');
  });

  it('keeps the note git adds when a file ends without a newline', () => {
    const [file] = splitDiff(
      lines(
        'diff --git a/a.txt b/a.txt',
        '@@ -1 +1 @@',
        '-one',
        '\\ No newline at end of file',
        '+two',
      ),
    );
    expect(file?.lines.map((line) => line.sign)).toEqual(['hunk', 'remove', 'note', 'add']);
    expect(file?.lines[2]?.text).toBe('No newline at end of file');
  });

  it('shows markup in a line as the text it is', () => {
    const [file] = splitDiff(
      lines('diff --git a/x.html b/x.html', '@@ -0,0 +1 @@', '+<img src=x onerror=alert(1)>'),
    );
    expect(file?.lines[1]).toEqual({ sign: 'add', text: '<img src=x onerror=alert(1)>' });
  });

  it('finds no files in an empty diff, or in text before the first header', () => {
    expect(splitDiff('')).toEqual([]);
    expect(splitDiff(lines('warning: something git said', '+not a file'))).toEqual([]);
  });
});
