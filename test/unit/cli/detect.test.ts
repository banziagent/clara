import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AGENT_COMMANDS,
  findAgentCommands,
  proposeChecks,
  proposeKey,
  proposeSetup,
} from '../../../cli/detect.js';
import { isValidKey } from '../../../library/model/ids.js';
import { fc } from '../../helpers/property.js';
import { tempDir } from '../../helpers/tmp.js';

const posix = process.platform !== 'win32';

function write(root: string, name: string, text: string, mode = 0o644): string {
  const path = join(root, name);
  writeFileSync(path, text, { mode });
  return path;
}

const packageJson = (scripts: unknown) => JSON.stringify({ name: 'x', scripts });

describe('proposeKey', () => {
  it('takes the first letters of a folder name with several words', () => {
    expect(proposeKey('web-app')).toBe('WA');
    expect(proposeKey('web_app')).toBe('WA');
    expect(proposeKey('My Cool Web App')).toBe('MCWA');
    expect(proposeKey('web2-app')).toBe('WA');
  });

  it('uses at most four words', () => {
    expect(proposeKey('a-b-c-d-e-f')).toBe('ABCD');
  });

  it('takes the first three letters of a one-word folder name', () => {
    expect(proposeKey('clara')).toBe('CLA');
    expect(proposeKey('Clara')).toBe('CLA');
    expect(proposeKey('go')).toBe('GO');
    expect(proposeKey('x86emu')).toBe('X86');
  });

  it('drops words that do not start with a letter, and an accent at the end of a word', () => {
    expect(proposeKey('café')).toBe('CAF');
    expect(proposeKey('2fast-app')).toBe('APP');
    expect(proposeKey('2024-report')).toBe('REP');
  });

  it('drops an accent inside a word without splitting the word', () => {
    expect(proposeKey('résumé')).toBe('RES');
    expect(proposeKey('Ünïcode')).toBe('UNI');
  });

  it('falls back to GEN when the name gives no valid key', () => {
    for (const name of ['', '   ', '123', '日本', '---', 'x', 'a-1b', '42-x']) {
      expect(proposeKey(name)).toBe('GEN');
    }
  });

  it('always gives a valid project key', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 40 }), (name) => {
        expect(isValidKey(proposeKey(name))).toBe(true);
      }),
    );
  });
});

describe('proposeChecks', () => {
  it('proposes nothing for an empty folder', () => {
    expect(proposeChecks(tempDir())).toEqual([]);
  });

  it('takes the check scripts of package.json in the order a person runs them', () => {
    const root = tempDir();
    write(
      root,
      'package.json',
      packageJson({
        test: 'vitest run',
        build: 'tsc',
        check: 'node check.js',
        typecheck: 'tsc --noEmit',
        lint: 'biome check .',
        start: 'node .',
      }),
    );
    expect(proposeChecks(root)).toEqual([
      { name: 'lint', run: 'npm run lint' },
      { name: 'typecheck', run: 'npm run typecheck' },
      { name: 'check', run: 'npm run check' },
      { name: 'test', run: 'npm test' },
    ]);
  });

  it.each([
    ['pnpm-lock.yaml', 'pnpm test', 'pnpm run lint'],
    ['yarn.lock', 'yarn test', 'yarn run lint'],
    ['bun.lockb', 'bun run test', 'bun run lint'],
    ['bun.lock', 'bun run test', 'bun run lint'],
    ['package-lock.json', 'npm test', 'npm run lint'],
  ])('runs the scripts with the package manager that %s names', (lockfile, test, lint) => {
    const root = tempDir();
    write(root, 'package.json', packageJson({ lint: 'eslint .', test: 'jest' }));
    write(root, lockfile, '');
    expect(proposeChecks(root)).toEqual([
      { name: 'lint', run: lint },
      { name: 'test', run: test },
    ]);
  });

  it("skips npm's placeholder test script, empty scripts and scripts that are not text", () => {
    const root = tempDir();
    write(
      root,
      'package.json',
      packageJson({
        test: 'echo "Error: no test specified" && exit 1',
        lint: '   ',
        typecheck: 42,
        check: ['tsc'],
      }),
    );
    expect(proposeChecks(root)).toEqual([]);
  });

  it('reads nothing from a package.json that is not JSON or has no scripts', () => {
    for (const text of ['{ not json', 'null', '42', '{"scripts": null}', '{"scripts": "lint"}']) {
      const root = tempDir();
      write(root, 'package.json', text);
      expect(proposeChecks(root)).toEqual([]);
    }
  });

  it('proposes cargo test for a Rust project', () => {
    const root = tempDir();
    write(root, 'Cargo.toml', '[package]\nname = "x"\n');
    expect(proposeChecks(root)).toEqual([{ name: 'cargo-test', run: 'cargo test' }]);
  });

  it('proposes go vet and go test for a Go project', () => {
    const root = tempDir();
    write(root, 'go.mod', 'module example.com/x\n');
    expect(proposeChecks(root)).toEqual([
      { name: 'go-vet', run: 'go vet ./...' },
      { name: 'go-test', run: 'go test ./...' },
    ]);
  });

  it('proposes ruff and pytest when pyproject.toml mentions them', () => {
    const root = tempDir();
    write(root, 'pyproject.toml', '[tool.ruff]\nline-length = 100\n[tool.pytest.ini_options]\n');
    expect(proposeChecks(root)).toEqual([
      { name: 'ruff', run: 'ruff check .' },
      { name: 'pytest', run: 'pytest' },
    ]);
    const other = tempDir();
    write(other, 'pyproject.toml', '[project]\nname = "ruffian-pytestish"\n');
    expect(proposeChecks(other)).toEqual([]);
  });

  it('lists the checks of every kind of project the folder is', () => {
    const root = tempDir();
    write(root, 'package.json', packageJson({ test: 'vitest' }));
    write(root, 'Cargo.toml', '');
    write(root, 'go.mod', '');
    expect(proposeChecks(root).map((check) => check.name)).toEqual([
      'test',
      'cargo-test',
      'go-vet',
      'go-test',
    ]);
  });

  it('falls back to the lint and test targets of a Makefile, in that order', () => {
    const root = tempDir();
    write(
      root,
      'Makefile',
      [
        '.PHONY: test lint',
        'test: build',
        '\tgo test ./...',
        'lint:',
        '\tgolangci-lint run',
        'build:',
      ].join('\r\n'),
    );
    expect(proposeChecks(root)).toEqual([
      { name: 'lint', run: 'make lint' },
      { name: 'test', run: 'make test' },
    ]);
  });

  it('does not count variables, recipe lines or longer names as Makefile targets', () => {
    const root = tempDir();
    write(root, 'Makefile', 'lint := eslint\ntest-all:\n\ttest: x\n\tlint:\n');
    expect(proposeChecks(root)).toEqual([]);
  });

  it('ignores the Makefile when another kind of project gave checks', () => {
    const root = tempDir();
    write(root, 'Makefile', 'lint:\ntest:\n');
    write(root, 'go.mod', '');
    expect(proposeChecks(root).map((check) => check.name)).toEqual(['go-vet', 'go-test']);
  });
});

describe('proposeSetup', () => {
  it('proposes nothing for an empty folder, or a project with no lockfile', () => {
    expect(proposeSetup(tempDir())).toEqual([]);
    const root = tempDir();
    write(root, 'package.json', packageJson({ test: 'vitest' }));
    write(root, 'requirements.txt', 'flask\n');
    expect(proposeSetup(root)).toEqual([]);
  });

  it('installs a Node project from its lockfile, in the form that will not change it', () => {
    const cases: [string[], string][] = [
      [['package-lock.json'], 'npm ci'],
      [['npm-shrinkwrap.json'], 'npm ci'],
      [['pnpm-lock.yaml'], 'pnpm install --frozen-lockfile'],
      [['yarn.lock'], 'yarn install --frozen-lockfile'],
      [['yarn.lock', '.yarnrc.yml'], 'yarn install --immutable'],
      [['bun.lock'], 'bun install --frozen-lockfile'],
      [['bun.lockb'], 'bun install --frozen-lockfile'],
      // The lockfile of the manager the checks are run with wins, as in proposeChecks.
      [['pnpm-lock.yaml', 'package-lock.json'], 'pnpm install --frozen-lockfile'],
    ];
    for (const [files, command] of cases) {
      const root = tempDir();
      write(root, 'package.json', packageJson({}));
      for (const file of files) write(root, file, '');
      expect(proposeSetup(root), files.join(', ')).toEqual([command]);
    }
  });

  it('needs a package.json beside a Node lockfile', () => {
    const root = tempDir();
    write(root, 'package-lock.json', '{}');
    expect(proposeSetup(root)).toEqual([]);
  });

  it('fetches what Rust and Go projects pinned, and syncs uv or Poetry projects', () => {
    const root = tempDir();
    write(root, 'Cargo.lock', '');
    write(root, 'go.sum', '');
    write(root, 'uv.lock', '');
    write(root, 'poetry.lock', '');
    expect(proposeSetup(root)).toEqual([
      'cargo fetch --locked',
      'go mod download',
      'uv sync --frozen',
    ]);
    const poetry = tempDir();
    write(poetry, 'poetry.lock', '');
    expect(proposeSetup(poetry)).toEqual(['poetry install --no-interaction']);
  });
});

describe('findAgentCommands', () => {
  /**
   * A fake program that would leave a mark if anything ran it, named the way this system
   * finds programs: on Windows by an extension in PATHEXT.
   */
  function program(dir: string, name: string, marker: string, mode = 0o755): void {
    write(dir, posix ? name : `${name}.cmd`, `#!/bin/sh\necho ran > "${marker}"\n`, mode);
  }

  it('finds nothing with no PATH or an empty one', () => {
    expect(findAgentCommands({}, 'linux')).toEqual([]);
    expect(findAgentCommands({ PATH: '' }, 'linux')).toEqual([]);
  });

  it.skipIf(!posix)('finds the agent programs on the PATH, in its own order, running none', () => {
    const root = tempDir();
    const marker = join(root, 'ran');
    const one = join(root, 'one');
    const two = join(root, 'two');
    mkdirSync(one);
    mkdirSync(two);
    program(one, 'gemini', marker);
    program(two, 'claude', marker);
    program(two, 'aider', marker);
    program(two, 'not-an-agent', marker);
    const env = { PATH: [one, join(root, 'missing'), '', two].join(delimiter) };
    expect(findAgentCommands(env, 'linux')).toEqual(['claude', 'gemini', 'aider']);
    expect(existsSync(marker)).toBe(false);
  });

  it.skipIf(!posix)('passes over files that cannot be run, folders and broken links', () => {
    const root = tempDir();
    const marker = join(root, 'ran');
    program(root, 'codex', marker, 0o644);
    mkdirSync(join(root, 'opencode'));
    symlinkSync(join(root, 'nowhere'), join(root, 'cursor-agent'));
    program(root, 'real', marker);
    symlinkSync(join(root, 'real'), join(root, 'claude'));
    expect(findAgentCommands({ PATH: root }, 'linux')).toEqual(['claude']);
    expect(existsSync(marker)).toBe(false);
  });

  it('finds every agent Clara knows when all of them are there', () => {
    const root = tempDir();
    for (const name of AGENT_COMMANDS) program(root, name, join(root, 'ran'));
    expect(findAgentCommands({ PATH: root })).toEqual(AGENT_COMMANDS);
  });

  it('on Windows, looks for the PATHEXT extensions in Path, split on semicolons', () => {
    const root = tempDir();
    const one = join(root, 'one');
    const two = join(root, 'two');
    mkdirSync(one);
    mkdirSync(two);
    // Windows needs no execute bit: these are plain files.
    write(one, 'codex.cmd', '');
    write(two, 'claude.exe', '');
    write(two, 'gemini.ps1', '');
    write(two, 'aider', '');
    const env = { Path: `${one};${two}`, PATHEXT: '.EXE;.CMD' };
    expect(findAgentCommands(env, 'win32')).toEqual(['claude', 'codex']);
  });

  it('on Windows, uses .EXE, .CMD and .BAT when PATHEXT is not set', () => {
    const root = tempDir();
    write(root, 'aider.bat', '');
    write(root, 'gemini.ps1', '');
    expect(findAgentCommands({ PATH: root }, 'win32')).toEqual(['aider']);
  });

  it('prefers PATH over Path', () => {
    const root = tempDir();
    const one = join(root, 'one');
    const two = join(root, 'two');
    mkdirSync(one);
    mkdirSync(two);
    program(one, 'claude', join(root, 'ran'));
    program(two, 'codex', join(root, 'ran'));
    expect(findAgentCommands({ PATH: one, Path: two })).toEqual(['claude']);
  });
});
