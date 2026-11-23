import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../../../cli/commands.js';
import { OPERATIONS } from '../../../library/ops/registry.js';

const ROOT = join(import.meta.dirname, '..', '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

/** Every command a person can type, as words: `add`, `sprint create`. */
const typed = new Set(COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? [])]));
const groups = new Set(
  COMMANDS.filter((c) => c.name.includes(' ')).map((c) => c.name.split(' ')[0]),
);

describe('the command table', () => {
  it('gives every operation offered on the command line a command', () => {
    const used = new Set(COMMANDS.flatMap((c) => [...(c.op ? [c.op] : []), ...(c.uses ?? [])]));
    const missing = OPERATIONS.filter((op) => op.doors.includes('cli') && !used.has(op.name));
    expect(missing.map((op) => op.name)).toEqual([]);
  });

  it('names only operations that exist, and runs directly only those offered here', () => {
    const find = (name: string) => OPERATIONS.find((candidate) => candidate.name === name);
    for (const command of COMMANDS) {
      if (command.op !== undefined) expect(find(command.op)?.doors, command.name).toContain('cli');
      // A combining command may also call operations the library keeps to itself, such as
      // `verify.record`, which only `clara verify` may call, after it ran the checks.
      for (const name of command.uses ?? []) {
        expect(find(name), `${command.name} names ${name}`).toBeDefined();
      }
    }
  });

  it('says what each command without an operation does, and what each does in a line', () => {
    for (const command of COMMANDS) {
      if (command.op === undefined) {
        expect(command.summary, command.name).toBeDefined();
        expect(command.description, command.name).toBeDefined();
        expect(command.uses, `${command.name} lists the operations it runs`).toBeDefined();
      }
      if (command.summary !== undefined) expect(command.summary).not.toMatch(/\.$/);
    }
  });

  it('has no two commands, aliases or short flags that collide', () => {
    const names = COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? [])]);
    expect(new Set(names).size).toBe(names.length);
    for (const command of COMMANDS) {
      const shorts = [
        ...Object.values(command.shorts ?? {}),
        ...(command.flags ?? []).flatMap((flag) => (flag.short ? [flag.short] : [])),
      ];
      expect(new Set(shorts).size, command.name).toBe(shorts.length);
      // These belong to every command.
      for (const global of ['q', 'h', 'C']) expect(shorts, command.name).not.toContain(global);
    }
  });

  it('gives every command an example that runs it', () => {
    for (const command of COMMANDS) {
      expect(command.examples?.length, command.name).toBeGreaterThan(0);
      for (const example of command.examples ?? []) {
        expect(example, command.name).toContain(`clara ${command.name}`);
      }
    }
  });
});

describe('the text Clara shows', () => {
  // A hint that names a command that does not exist sends a person, or an agent, nowhere.
  // Regression: hints named `clara review` and `clara update`, which were never commands.
  it('names only commands that exist', () => {
    const wrong: string[] = [];
    for (const file of [...sourceFiles(join(ROOT, 'library')), ...sourceFiles(join(ROOT, 'cli'))]) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/`clara ([a-z][a-z-]*)(?: ([a-z][a-z-]*))?/g)) {
        const [, first, second] = match as unknown as [string, string, string | undefined];
        const known =
          first === 'help' ||
          (second !== undefined && typed.has(`${first} ${second}`)) ||
          typed.has(first) ||
          groups.has(first);
        if (!known) wrong.push(`${file.slice(ROOT.length + 1)}: clara ${first}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  // Help, hints, tool descriptions and the skill send people and agents to docs files by path,
  // and an agent reads them from the installed package. Regression: the package shipped no
  // docs, so `clara help mcp` pointed at a docs/MCP.md that was not there.
  it('names only docs files the package ships', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { files: string[] };
    const shipped = new Set(pkg.files);
    const named = new Map<string, string>();
    const code = ['cli', 'library', 'mcp', 'server'].flatMap((dir) => sourceFiles(join(ROOT, dir)));
    const skill = readdirSync(join(ROOT, 'plugin/skills/clara')).map((name) =>
      join(ROOT, 'plugin/skills/clara', name),
    );
    for (const file of [...code, ...skill]) {
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        // A comment is read by whoever reads the source, in the repository.
        if (file.endsWith('.ts') && /^\s*(\*|\/\/|\/\*)/.test(line)) continue;
        for (const [doc] of line.matchAll(/docs\/[A-Z][A-Z-]*\.md/g)) {
          named.set(doc, file.slice(ROOT.length + 1));
        }
      }
    }
    expect(named.size).toBeGreaterThan(0);
    const missing = [...named].filter(([doc]) => !shipped.has(doc)).map(([d, f]) => `${f}: ${d}`);
    expect(missing).toEqual([]);
    // The two references a person or an agent looks for first.
    expect(shipped.has('docs/CLI.md') && shipped.has('docs/MCP.md')).toBe(true);
  });
});
