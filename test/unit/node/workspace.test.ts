/**
 * Workspace mode's files (D13, 2): `workspace.json`, the projects in it, and the `.clara.json`
 * link a repository keeps. A link is followed only to a folder that says it is a workspace, and
 * only into a folder named by a valid key (D15).
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isClaraError } from '../../../library/errors.js';
import {
  ensureWorkspace,
  LINK_FILE,
  readLink,
  readWorkspace,
  WORKSPACE_FILE,
  workspaceProjects,
  writeLink,
} from '../../../library/node/workspace.js';
import { diskStorage } from '../../../library/storage/fs.js';
import { tempDir } from '../../helpers/tmp.js';

const base = (): string => realpathSync.native(tempDir('clara-ws-'));

/** The code of the ClaraError `run` throws. */
function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (isClaraError(error)) return error.code;
    throw error;
  }
  throw new Error('it did not throw');
}

function project(ws: string, key: string): string {
  const dir = join(ws, key);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'config.json'), '{}\n');
  return dir;
}

describe('ensureWorkspace', () => {
  it('makes a new folder a workspace, and reads it back the second time', () => {
    const dir = join(base(), 'boards');
    expect(ensureWorkspace(dir, 'boards')).toEqual({
      workspace: { dir, name: 'boards' },
      created: true,
    });
    expect(JSON.parse(readFileSync(join(dir, WORKSPACE_FILE), 'utf8'))).toEqual({
      v: 1,
      name: 'boards',
    });
    expect(ensureWorkspace(dir, 'another name')).toEqual({
      workspace: { dir, name: 'boards' },
      created: false,
    });
  });

  it('names a workspace from a folder name of any length, never failing on it', () => {
    const long = join(base(), 'b'.repeat(150));
    expect(ensureWorkspace(long, 'b'.repeat(150)).workspace.name).toBe('b'.repeat(100));
    expect(readWorkspace(long).name).toBe('b'.repeat(100));
    expect(ensureWorkspace(join(base(), 'blank'), '   ').workspace.name).toBe('workspace');
  });

  it('takes an empty folder, or one that is only a git repository', () => {
    const empty = join(base(), 'empty');
    mkdirSync(empty);
    expect(ensureWorkspace(empty, 'empty').created).toBe(true);
    const repo = join(base(), 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    expect(ensureWorkspace(repo, 'repo').created).toBe(true);
  });

  it('leaves a folder that holds other files alone, and refuses a file', () => {
    const full = base();
    writeFileSync(join(full, 'notes.md'), 'mine\n');
    expect(codeOf(() => ensureWorkspace(full, 'x'))).toBe('INVALID_INPUT');
    expect(readWorkspaceOrNone(full)).toBe('NO_BOARD');
    const file = join(base(), 'file');
    writeFileSync(file, '');
    expect(codeOf(() => ensureWorkspace(file, 'x'))).toBe('INVALID_INPUT');
  });
});

function readWorkspaceOrNone(dir: string): string {
  return codeOf(() => readWorkspace(dir));
}

describe('readWorkspace', () => {
  it('refuses a folder with no workspace.json, and one that is not valid', () => {
    const dir = base();
    expect(readWorkspaceOrNone(dir)).toBe('NO_BOARD');
    writeFileSync(join(dir, WORKSPACE_FILE), '{ not json');
    expect(readWorkspaceOrNone(dir)).toBe('PARSE_ERROR');
    writeFileSync(join(dir, WORKSPACE_FILE), '{"v":2,"name":"x"}');
    expect(readWorkspaceOrNone(dir)).toBe('PARSE_ERROR');
  });
});

describe('workspaceProjects', () => {
  it('lists the folders named by a key that hold a board, in key order', () => {
    const dir = join(base(), 'boards');
    const { workspace } = ensureWorkspace(dir, 'boards');
    project(dir, 'WEB');
    project(dir, 'API');
    mkdirSync(join(dir, 'DOCS')); // no board yet
    project(dir, 'notes'); // not a key
    writeFileSync(join(dir, 'README.md'), '');
    expect(workspaceProjects(workspace)).toEqual([
      { key: 'API', dir: join(dir, 'API') },
      { key: 'WEB', dir: join(dir, 'WEB') },
    ]);
  });
});

describe('links', () => {
  it('writes the workspace relative to the repository, with /, and follows it back', () => {
    const top = base();
    const repo = join(top, 'code', 'web');
    mkdirSync(repo, { recursive: true });
    const { workspace } = ensureWorkspace(join(top, 'boards'), 'boards');
    const file = writeLink(repo, workspace, 'WEB');
    expect(file).toBe(join(repo, LINK_FILE));
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      workspace: '../../boards',
      project: 'WEB',
    });
    expect(readLink(repo)).toEqual({
      workspace,
      project: 'WEB',
      dir: join(top, 'boards', 'WEB'),
      file,
    });
  });

  it('follows a link that names the workspace by its absolute path, as on another drive', () => {
    const top = base();
    const repo = join(top, 'web');
    mkdirSync(repo);
    const { workspace } = ensureWorkspace(join(top, 'boards'), 'boards');
    writeFileSync(
      join(repo, LINK_FILE),
      JSON.stringify({ workspace: workspace.dir, project: 'WEB' }),
    );
    expect(readLink(repo)?.dir).toBe(join(top, 'boards', 'WEB'));
  });

  it('refuses a link naming another machine, before looking there', () => {
    const repo = base();
    for (const workspace of [
      '//host/share/boards',
      '\\\\host\\share',
      '\\\\?\\C:\\boards',
      '\\\\.\\pipe',
    ]) {
      writeFileSync(join(repo, LINK_FILE), JSON.stringify({ workspace, project: 'WEB' }));
      expect(
        codeOf(() => readLink(repo)),
        workspace,
      ).toBe('PARSE_ERROR');
    }
  });

  it.skipIf(process.platform === 'win32')(
    'refuses a link file that is a symbolic link, to read or to write, even a dangling one',
    () => {
      const top = base();
      const repo = join(top, 'web');
      mkdirSync(repo);
      const { workspace } = ensureWorkspace(join(top, 'boards'), 'boards');
      const real = join(top, 'real.json');
      writeFileSync(real, JSON.stringify({ workspace: '../boards', project: 'WEB' }));
      symlinkSync(real, join(repo, LINK_FILE));
      expect(codeOf(() => readLink(repo))).toBe('INVALID_PATH');
      expect(codeOf(() => writeLink(repo, workspace, 'WEB'))).toBe('INVALID_PATH');

      const other = join(top, 'api');
      mkdirSync(other);
      const target = join(top, 'outside', 'written.json');
      symlinkSync(target, join(other, LINK_FILE));
      expect(codeOf(() => writeLink(other, workspace, 'API'))).toBe('INVALID_PATH');
      expect(existsSync(target)).toBe(false);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'neither lists nor opens a project folder that is a symbolic link out of the workspace',
    async () => {
      // A cloned workspace could hold WEB as a link to anywhere on the machine.
      const top = base();
      const { workspace } = ensureWorkspace(join(top, 'boards'), 'boards');
      const outside = join(top, 'outside');
      mkdirSync(outside);
      writeFileSync(join(outside, 'config.json'), '{}');
      symlinkSync(outside, join(workspace.dir, 'WEB'));
      expect(workspaceProjects(workspace)).toEqual([]);

      const repo = join(top, 'web');
      mkdirSync(repo);
      writeFileSync(
        join(repo, LINK_FILE),
        JSON.stringify({ workspace: '../boards', project: 'WEB' }),
      );
      const link = readLink(repo);
      expect(link?.dir).toBe(join(workspace.dir, 'WEB'));
      const disk = diskStorage(link?.dir ?? '');
      await expect(disk.read('config.json')).rejects.toMatchObject({ code: 'INVALID_PATH' });
      await expect(disk.list('')).rejects.toMatchObject({ code: 'INVALID_PATH' });
    },
  );

  it.skipIf(process.platform === 'win32')(
    'writes a link that leads to the workspace from the repository however it was reached',
    () => {
      const top = base();
      const repo = join(top, 'deep', 'code', 'web');
      mkdirSync(repo, { recursive: true });
      // The repository reached through a symbolic link, as macOS's /var is one to /private/var.
      symlinkSync(join(top, 'deep', 'code'), join(top, 'alias'));
      const { workspace } = ensureWorkspace(join(top, 'boards'), 'boards');
      writeLink(join(top, 'alias', 'web'), workspace, 'WEB');
      expect(JSON.parse(readFileSync(join(repo, LINK_FILE), 'utf8')).workspace).toBe(
        '../../../boards',
      );
      expect(readLink(repo)?.dir).toBe(join(top, 'boards', 'WEB'));
      expect(readLink(join(top, 'alias', 'web'))?.dir).toBe(join(top, 'boards', 'WEB'));
    },
  );

  it('is nothing when the repository has no link', () => {
    expect(readLink(base())).toBeUndefined();
  });

  it('refuses a link to a folder that is no workspace, rather than ignoring it', () => {
    const repo = base();
    const elsewhere = base();
    writeFileSync(join(repo, LINK_FILE), JSON.stringify({ workspace: elsewhere, project: 'WEB' }));
    expect(codeOf(() => readLink(repo))).toBe('NO_BOARD');
    writeFileSync(join(repo, LINK_FILE), JSON.stringify({ workspace: '../gone', project: 'WEB' }));
    expect(codeOf(() => readLink(repo))).toBe('NO_BOARD');
  });

  it('never leads out of the workspace: the project must be a key', () => {
    const top = base();
    const repo = join(top, 'repo');
    mkdirSync(repo);
    ensureWorkspace(join(top, 'boards'), 'boards');
    for (const project of ['../repo', '..', 'web', '/etc', 'A/B', '']) {
      writeFileSync(join(repo, LINK_FILE), JSON.stringify({ workspace: '../boards', project }));
      expect(
        codeOf(() => readLink(repo)),
        project,
      ).toBe('PARSE_ERROR');
    }
  });

  it('refuses a link that is not JSON, or not a link', () => {
    const repo = base();
    writeFileSync(join(repo, LINK_FILE), 'workspace = ../boards');
    expect(codeOf(() => readLink(repo))).toBe('PARSE_ERROR');
    writeFileSync(join(repo, LINK_FILE), '{"project":"WEB"}');
    expect(codeOf(() => readLink(repo))).toBe('PARSE_ERROR');
  });
});
