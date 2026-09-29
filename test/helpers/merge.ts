/**
 * What `git merge` does to a board, file by file, for testing what `clara doctor` finds and
 * fixes afterwards. Two branches start from `base`; a file changed on one side takes that
 * side, and a file changed differently on both sides either merges line by line (`union`,
 * as `.gitattributes` asks for the activity log) or gets conflict markers around the lines
 * that differ, as git writes them.
 */

export type Files = Record<string, string>;

function lines(text: string): string[] {
  return text === '' ? [] : text.replace(/\n$/, '').split('\n');
}

/** Ours, then the lines only theirs has, each once: git's `merge=union`. */
function union(ours: string, theirs: string): string {
  const seen = new Set(lines(ours));
  const added = lines(theirs).filter((line) => !seen.has(line));
  return [...lines(ours), ...added].map((line) => `${line}\n`).join('');
}

/** One conflict around the lines the two versions do not share at the start and the end. */
export function conflict(ours: string, theirs: string): string {
  const a = lines(ours);
  const b = lines(theirs);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end += 1;
  }
  const out = [
    ...a.slice(0, start),
    '<<<<<<< HEAD',
    ...a.slice(start, a.length - end),
    '=======',
    ...b.slice(start, b.length - end),
    '>>>>>>> theirs',
    ...a.slice(a.length - end),
  ];
  return out.map((line) => `${line}\n`).join('');
}

export function mergeBranches(
  base: Files,
  ours: Files,
  theirs: Files,
  options: { union?: RegExp } = {},
): Files {
  const merged: Files = {};
  const paths = new Set([...Object.keys(ours), ...Object.keys(theirs)]);
  for (const path of [...paths].sort()) {
    const [b, o, t] = [base[path], ours[path], theirs[path]];
    let result: string | undefined;
    if (o === t || t === b) result = o;
    else if (o === b) result = t;
    else if (o === undefined || t === undefined) result = o ?? t;
    else if (options.union?.test(path)) result = union(o, t);
    else result = conflict(o, t);
    if (result !== undefined) merged[path] = result;
  }
  return merged;
}
