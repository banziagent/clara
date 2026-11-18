/**
 * `clara setup <agent>`, run as a person runs it. Each agent's files are held to goldens in
 * `test/fixtures/setup/<agent>/`: `before` is a repository with the agent's files as a team
 * might have them, `after` is what setup leaves, `files.txt` every file it writes and
 * `output.txt` what it prints. Update them on purpose with
 * `npx vitest run test/integration/cli-setup.test.ts -u`, and read the diff.
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tomlValue } from '../../cli/config-edit.js';
import { MARKETPLACE, SETUP_AGENTS, shellWord } from '../../cli/setup.js';
import { PACKAGE_NAME } from '../../library/version.js';
import {
  agentsBlock,
  BLOCK_END,
  mainSkillFiles,
  PLUGIN_DIR,
  SETUP_NOTE,
} from '../../mcp/channels.js';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const root = resolve(import.meta.dirname, '../..');
const fixtures = join(root, 'test/fixtures/setup');
const queries = readFileSync(join(root, PLUGIN_DIR, 'skills/clara/queries.md'), 'utf8');
const SKILL = mainSkillFiles(queries, PACKAGE_NAME, SETUP_NOTE);

/** Every file under a folder, by its path from there, leaving out the board and git's own. */
function tree(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) {
        if (at === dir && (entry.name === '.clara' || entry.name === '.git')) continue;
        walk(path);
      } else out.push(relative(dir, path).split('\\').join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

/** Each file's text and when it was last written, to show a second run touched nothing. */
function snapshot(dir: string): Map<string, { text: string; mtime: number }> {
  return new Map(
    tree(dir).map((path) => {
      const full = join(dir, path);
      return [path, { text: readFileSync(full, 'utf8'), mtime: statSync(full).mtimeMs }];
    }),
  );
}

/** A repository with a board, and the agent's files from its `before` fixture. */
async function repository(agent?: string) {
  const s = cliSession();
  await s.ok(['init', '--yes', '--key', 'WEB']);
  if (agent !== undefined) cpSync(join(fixtures, agent, 'before'), s.dir, { recursive: true });
  return s;
}

/** Where an agent keeps the clara skill, in a repository. */
const skillFolder = (agent: string) =>
  agent === 'claude' ? '.claude/skills/clara' : '.agents/skills/clara';

const NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity',
  opencode: 'OpenCode',
  copilot: 'Copilot CLI',
};

describe.each(SETUP_AGENTS.map((agent) => [agent]))('clara setup %s', (agent) => {
  it('writes the agent’s files, changing only Clara’s entry and Clara’s block', async () => {
    const s = await repository(agent);
    const out = await s.ok(['setup', agent]);
    await expect(out).toMatchFileSnapshot(join(fixtures, agent, 'output.txt'));

    const files = tree(s.dir);
    await expect(`${files.join('\n')}\n`).toMatchFileSnapshot(join(fixtures, agent, 'files.txt'));
    const folder = skillFolder(agent);
    for (const path of files) {
      const text = readFileSync(join(s.dir, path), 'utf8');
      if (path.startsWith(`${folder}/`)) {
        // The skill is the plugin's, with the note that says setup wrote it.
        const expected = SKILL.find((file) => `${folder}/${file.path}` === path);
        expect(expected, path).toBeDefined();
        expect(text, path).toBe(expected?.content);
      } else {
        await expect(text).toMatchFileSnapshot(join(fixtures, agent, 'after', path));
      }
    }
    expect(files.filter((path) => path.startsWith(`${folder}/`))).toHaveLength(SKILL.length);
  });

  it('changes nothing the second time, not even a file’s time', async () => {
    const s = await repository(agent);
    await s.ok(['setup', agent]);
    const first = snapshot(s.dir);
    const out = await s.ok(['setup', agent]);
    expect(out).toBe(`${NAMES[agent]} is already set up in this repository; nothing changed.\n`);
    expect(snapshot(s.dir)).toEqual(first);
  });

  it('says what it would do with --dry-run, and writes nothing', async () => {
    const s = await repository(agent);
    const before = snapshot(s.dir);
    const out = await s.ok(['setup', agent, '--dry-run']);
    expect(out).toContain(`Would set up ${NAMES[agent]} in this repository:`);
    expect(out).toMatch(/would (create|update)/);
    expect(out).toContain('Nothing was written: --dry-run.');
    expect(out).not.toContain('Commit these files');
    expect(snapshot(s.dir)).toEqual(before);
  });
});

describe('clara setup, in a repository', () => {
  it('keeps what a person wrote around the block, and puts back a block they edited', async () => {
    const s = await repository();
    writeFileSync(join(s.dir, 'AGENTS.md'), '# Mine\n');
    await s.ok(['setup', 'codex']);
    const path = join(s.dir, 'AGENTS.md');
    const edited = readFileSync(path, 'utf8')
      .replace('# Mine\n', '# Mine, edited\n')
      .replace('## Clara', '## Clara, edited inside the block')
      .concat('\nMore of mine, after the block.\n');
    writeFileSync(path, edited);

    const out = await s.ok(['setup', 'codex']);
    expect(out).toMatch(/updated +AGENTS\.md/);
    expect(readFileSync(path, 'utf8')).toBe(
      `# Mine, edited\n\n${agentsBlock(PACKAGE_NAME)}\n\nMore of mine, after the block.\n`,
    );
  });

  it('puts the block in AGENTS.md when CLAUDE.md imports it, so it is written once', async () => {
    const s = await repository();
    writeFileSync(join(s.dir, 'CLAUDE.md'), '@AGENTS.md\n\nClaude only: keep answers short.\n');
    await s.ok(['setup', 'claude']);
    expect(readFileSync(join(s.dir, 'CLAUDE.md'), 'utf8')).toBe(
      '@AGENTS.md\n\nClaude only: keep answers short.\n',
    );
    expect(readFileSync(join(s.dir, 'AGENTS.md'), 'utf8')).toBe(`${agentsBlock(PACKAGE_NAME)}\n`);
  });

  it('writes through a link that stays inside the repository, and keeps the link', async () => {
    const s = await repository();
    writeFileSync(join(s.dir, 'AGENTS.md'), '# Shared\n');
    symlinkSync('AGENTS.md', join(s.dir, 'CLAUDE.md'));
    await s.ok(['setup', 'claude']);
    expect(readFileSync(join(s.dir, 'AGENTS.md'), 'utf8')).toBe(
      `# Shared\n\n${agentsBlock(PACKAGE_NAME)}\n`,
    );
    expect(statSync(join(s.dir, 'CLAUDE.md')).isFile()).toBe(true);
    expect(readdirSync(s.dir)).toContain('CLAUDE.md');
    expect((await import('node:fs')).lstatSync(join(s.dir, 'CLAUDE.md')).isSymbolicLink()).toBe(
      true,
    );
  });

  it('keeps a file’s permissions when it changes it', async () => {
    const s = await repository('gemini');
    const settings = join(s.dir, '.gemini/settings.json');
    chmodSync(settings, 0o600);
    await s.ok(['setup', 'gemini']);
    // Windows has no POSIX modes: Node reports every writable file as 0o666 there.
    if (process.platform !== 'win32') expect(statSync(settings).mode & 0o777).toBe(0o600);
    expect(readFileSync(settings, 'utf8')).toContain('"clara"');
  });

  it('follows no link out of the repository, and then writes nothing at all', async () => {
    const s = await repository();
    const outside = join(tempDir('clara-outside-'), 'AGENTS.md');
    writeFileSync(outside, '# Somewhere else\n');
    symlinkSync(outside, join(s.dir, 'AGENTS.md'));
    const before = tree(s.dir);

    const result = await s.clara(['setup', 'codex']);
    expect(result.code).toBe(3);
    expect(result.err).toContain('refused: Clara changed nothing');
    expect(result.err).toMatch(/AGENTS\.md: it leads outside .*, through a link, to /);
    expect(result.err).toContain('follows no link out of it');
    expect(readFileSync(outside, 'utf8')).toBe('# Somewhere else\n');
    // The other two files, which it could write, are not written either.
    expect(tree(s.dir)).toEqual(before);
  });

  it('refuses a settings file it cannot read for sure, with the steps to do it by hand', async () => {
    const s = await repository();
    mkdirSync(join(s.dir, '.cursor'));
    writeFileSync(join(s.dir, '.cursor/mcp.json'), '{\n  "mcpServers": {\n}\n');
    const result = await s.clara(['setup', 'cursor', '--json']);
    expect(result.code).toBe(3);
    const { error } = JSON.parse(result.err);
    expect(error).toMatchObject({ code: 'UNSAFE_EDIT', kind: 'refused' });
    expect(error.details.files).toEqual([
      {
        path: '.cursor/mcp.json',
        why: expect.stringMatching(/^it is not valid JSON: .* on line 4$/),
      },
    ]);
    expect(error.hint).toContain(
      'Add Clara\'s server to .cursor/mcp.json by hand, at "mcpServers" › "clara":',
    );
    expect(error.hint).toContain(`"args":["-y","${PACKAGE_NAME}","mcp","--as","agent:cursor"]`);
    expect(error.hint).toContain('Then run `clara setup cursor` again');
    expect(existsSync(join(s.dir, 'AGENTS.md'))).toBe(false);
    expect(existsSync(join(s.dir, '.agents'))).toBe(false);
  });

  it('leaves a skill named clara that a person wrote, and writes nothing at all', async () => {
    const s = await repository();
    const guide = '---\nname: clara\ndescription: My own notes on Clara.\n---\n\nMine.\n';
    mkdirSync(join(s.dir, '.agents/skills/clara'), { recursive: true });
    writeFileSync(join(s.dir, '.agents/skills/clara/SKILL.md'), guide);
    const result = await s.clara(['setup', 'cursor']);
    expect(result.code).toBe(3);
    expect(result.err).toContain(
      '.agents/skills/clara/SKILL.md: Clara did not write the skill there',
    );
    expect(result.err).toContain('Move or rename .agents/skills/clara');
    expect(tree(s.dir)).toEqual(['.agents/skills/clara/SKILL.md']);
    expect(readFileSync(join(s.dir, '.agents/skills/clara/SKILL.md'), 'utf8')).toBe(guide);

    // A folder with no guide, but a file of someone else's in it, is not Clara's either.
    const t = await repository();
    mkdirSync(join(t.dir, '.agents/skills/clara'), { recursive: true });
    writeFileSync(join(t.dir, '.agents/skills/clara/tools.md'), 'Mine.\n');
    const other = await t.clara(['setup', 'cursor']);
    expect(other.code).toBe(3);
    expect(other.err).toContain(
      '.agents/skills/clara/tools.md: a file Clara did not write is there',
    );
    expect(tree(t.dir)).toEqual(['.agents/skills/clara/tools.md']);
  });

  it('rewrites a skill folder Clara wrote, or one copied from the plugin', async () => {
    const s = await repository();
    await s.ok(['setup', 'cursor']);
    const guide = join(s.dir, '.agents/skills/clara/SKILL.md');
    writeFileSync(guide, `${readFileSync(guide, 'utf8')}\nA line someone added.\n`);
    writeFileSync(join(s.dir, '.agents/skills/clara/tools.md'), 'Old.\n');
    await s.ok(['setup', 'cursor']);
    for (const file of SKILL) {
      const text = readFileSync(join(s.dir, '.agents/skills/clara', file.path), 'utf8');
      expect(text, file.path).toBe(file.content);
    }

    const t = await repository();
    cpSync(join(root, PLUGIN_DIR, 'skills/clara'), join(t.dir, '.agents/skills/clara'), {
      recursive: true,
    });
    await t.ok(['setup', 'cursor']);
    const copied = readFileSync(join(t.dir, '.agents/skills/clara/SKILL.md'), 'utf8');
    expect(copied).toBe(SKILL.find((file) => file.path === 'SKILL.md')?.content);
  });

  it('refuses a block whose markers are broken, rather than guess which lines are Clara’s', async () => {
    const s = await repository();
    writeFileSync(join(s.dir, 'GEMINI.md'), `# Mine\n\nNo opening line, but\n${BLOCK_END}\n`);
    const result = await s.clara(['setup', 'gemini']);
    expect(result.code).toBe(3);
    expect(result.err).toContain(
      "GEMINI.md: it has the line that closes Clara's block but not the line that opens it.",
    );
    expect(existsSync(join(s.dir, '.gemini'))).toBe(false);
  });

  it('leaves Codex settings alone when they start Clara themselves, or would swallow a setting', async () => {
    const s = await repository();
    mkdirSync(join(s.dir, '.codex'));
    const config = join(s.dir, '.codex/config.toml');
    writeFileSync(config, '[mcp_servers.clara]\ncommand = "clara-dev"\n');
    const own = await s.clara(['setup', 'codex']);
    expect(own.code).toBe(3);
    expect(own.err).toContain("it sets mcp_servers.clara itself, outside Clara's block");

    // A setting a person put below Clara's block would be read as part of Clara's table.
    writeFileSync(config, '');
    await s.ok(['setup', 'codex']);
    writeFileSync(config, `${readFileSync(config, 'utf8')}model = "gpt-5-codex"\n`);
    const after = await s.clara(['setup', 'codex']);
    expect(after.code).toBe(3);
    expect(after.err).toContain("so TOML reads it as part of Clara's table");
  });

  it('leaves an OpenCode config in the older shape alone', async () => {
    const s = await repository();
    writeFileSync(
      join(s.dir, 'opencode.json'),
      '{\n  "mcp": {\n    "github": { "type": "local", "command": ["gh", "mcp"] }\n  }\n}\n',
    );
    const result = await s.clara(['setup', 'opencode']);
    expect(result.code).toBe(3);
    expect(result.err).toContain('the shape OpenCode 2 replaced with "mcp.servers"');
  });

  it('leaves a Copilot file of bare servers alone, and notes the .mcp.json Copilot also reads', async () => {
    const s = await repository();
    mkdirSync(join(s.dir, '.github'));
    writeFileSync(join(s.dir, '.github/mcp.json'), '{"github": {"command": "gh"}}\n');
    const bare = await s.clara(['setup', 'copilot']);
    expect(bare.code).toBe(3);
    expect(bare.err).toContain('without the "mcpServers" key around them');

    writeFileSync(join(s.dir, '.github/mcp.json'), '');
    await s.ok(['setup', 'claude']);
    const out = await s.ok(['setup', 'copilot']);
    expect(out).toContain('Copilot CLI also reads .mcp.json, which starts Clara for Claude Code');
  });

  it('needs a board when it writes into a repository', async () => {
    const s = cliSession();
    const result = await s.clara(['setup', 'codex']);
    expect(result.code).toBe(1);
    expect(result.err).toContain('clara init');
    expect(tree(s.dir)).toEqual([]);
  });

  it('suggests the agent meant, and knows the other names people use', async () => {
    const s = await repository();
    const result = await s.clara(['setup', 'codx']);
    expect(result.code).toBe(2);
    expect(result.err).toContain('Clara cannot set up "codx".');
    expect(result.err).toContain('Did you mean codex?');
    expect(await s.ok(['setup', 'agy', '--dry-run'])).toContain('Would set up Antigravity');
    expect(await s.ok(['setup', 'Claude-Code', '--dry-run'])).toContain('Would set up Claude Code');
  });

  it('says which agents are set up from documentation alone', async () => {
    const s = await repository();
    expect(await s.ok(['setup', 'claude'])).not.toContain('Experimental');
    expect(await s.ok(['setup', 'cursor'])).toContain(
      "Experimental: written from Cursor's documentation, read 2026-11-16, and not tested against the real CLI.",
    );
  });
});

describe('clara setup --global', () => {
  /** A home folder of its own, and the folders Codex and Copilot CLI can be moved to. */
  function homes() {
    const home = tempDir('clara-home-');
    const elsewhere = tempDir('clara-agent-homes-');
    return {
      home,
      env: { HOME: home },
      moved: {
        HOME: home,
        CODEX_HOME: join(elsewhere, 'codex'),
        COPILOT_HOME: join(elsewhere, 'copilot'),
      },
      elsewhere,
    };
  }

  const expected: Record<string, string[]> = {
    codex: ['.agents/skills/clara/', '.codex/AGENTS.md', '.codex/config.toml'],
    cursor: ['.agents/skills/clara/', '.cursor/mcp.json'],
    gemini: ['.agents/skills/clara/', '.gemini/GEMINI.md', '.gemini/settings.json'],
    antigravity: [
      '.gemini/AGENTS.md',
      '.gemini/config/mcp_config.json',
      '.gemini/config/skills/clara/',
    ],
    opencode: [
      '.agents/skills/clara/',
      '.config/opencode/AGENTS.md',
      '.config/opencode/opencode.json',
    ],
    copilot: [
      '.agents/skills/clara/',
      '.copilot/copilot-instructions.md',
      '.copilot/mcp-config.json',
    ],
  };

  it.each(Object.entries(expected))(
    'writes %s’s user settings in the home folder, and needs no board',
    async (agent, paths) => {
      const s = cliSession();
      const { home, env } = homes();
      const out = await s.ok(['setup', agent, '--global'], { env });
      expect(out).toContain(`Set up ${NAMES[agent]} for your user account:`);
      expect(out).not.toContain('Commit these files');
      const written = tree(home).map((path) =>
        path.includes('/skills/clara/')
          ? `${path.slice(0, path.indexOf('/skills/clara/'))}/skills/clara/`
          : path,
      );
      expect([...new Set(written)].sort()).toEqual(paths);
      for (const path of paths) expect(out).toContain(`~/${path}`);
      // The settings start Clara in any repository, so npx looks it up from the home folder
      // (test/security/launcher.test.ts).
      const settings = paths.filter((path) => /\.(json|toml)$/.test(path));
      expect(settings).toHaveLength(1);
      const text = readFileSync(join(home, settings[0] ?? ''), 'utf8');
      expect(text.replace(/\s+/g, '')).toContain(
        `"--prefix",${JSON.stringify(home)},${JSON.stringify(PACKAGE_NAME)}`,
      );
      expect(tree(s.dir)).toEqual([]);
      expect(await s.ok(['setup', agent, '--global'], { env })).toContain('nothing changed');
    },
  );

  it('writes Codex and Copilot CLI settings where CODEX_HOME and COPILOT_HOME move them', async () => {
    const s = cliSession();
    const { home, moved, elsewhere } = homes();
    await s.ok(['setup', 'codex', '--global'], { env: moved });
    await s.ok(['setup', 'copilot', '--global'], { env: moved });
    expect(tree(elsewhere)).toEqual([
      'codex/AGENTS.md',
      'codex/config.toml',
      'copilot/mcp-config.json',
    ]);
    expect(readFileSync(join(elsewhere, 'codex/config.toml'), 'utf8')).toContain(
      `args = ${tomlValue(['-y', '--prefix', home, PACKAGE_NAME, 'mcp', '--as', 'agent:codex'])}`,
    );
    expect(tree(home)).toContain('.copilot/copilot-instructions.md');
  });

  it('prints the steps for Claude Code’s user settings, and writes nothing', async () => {
    const s = cliSession();
    const { home, env } = homes();
    const out = await s.ok(['setup', 'claude', '--global'], { env });
    expect(out).toContain(`claude plugin install clara --marketplace ${MARKETPLACE}`);
    expect(out).toContain(
      `claude mcp add --scope user clara -- npx -y --prefix ${home} ${PACKAGE_NAME} mcp --as agent:claude`,
    );
    expect(tree(home)).toEqual([]);

    // A home folder the shell would split or unquote is quoted, so the line can be pasted.
    const odd = join(home, "Ada's files");
    const quoted = await s.ok(['setup', 'claude', '--global'], { env: { HOME: odd } });
    expect(quoted).toContain(`npx -y --prefix ${shellWord(odd)} ${PACKAGE_NAME} mcp`);
  });

  it('quotes a word the way the person’s shell reads it back', () => {
    expect(shellWord('/home/ada/.clara', 'linux')).toBe('/home/ada/.clara');
    expect(shellWord("/home/Ada's files", 'darwin')).toBe("'/home/Ada'\\''s files'");
    expect(shellWord('C:\\Users\\RUNNER~1\\AppData', 'win32')).toBe('C:\\Users\\RUNNER~1\\AppData');
    expect(shellWord("C:\\Users\\Ada's files", 'win32')).toBe('"C:\\Users\\Ada\'s files"');
  });

  it('will not guess the home folder', async () => {
    const s = cliSession();
    const result = await s.clara(['setup', 'cursor', '--global']);
    expect(result.code).toBe(2);
    expect(result.err).toContain('neither HOME nor USERPROFILE is set');
  });

  it('names the marketplace this repository is', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(pkg.repository.url).toBe(`git+https://github.com/${MARKETPLACE}.git`);
  });
});
