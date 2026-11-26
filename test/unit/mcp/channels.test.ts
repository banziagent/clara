/**
 * Every channel that gives an agent the working agreement carries the one text from
 * `library/context/agreement.ts`, word for word: the MCP instructions, the guide resource, the
 * plugin's main skill as generated and as committed, and the block `clara setup` writes into
 * `AGENTS.md`. The dispatch prompt joins this table in M5. The plugin's files are held to the
 * server too: each tool and resource a skill names exists, and each file says what
 * `package.json` says.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { agreementMarkdown, WORKING_AGREEMENT } from '../../../library/context/agreement.js';
import {
  agentsBlock,
  BLOCK_BEGIN,
  BLOCK_END,
  HOOK_SCRIPT,
  HOOK_TIMEOUT_SECONDS,
  MAIN_SKILL,
  mainSkillFiles,
  PLUGIN_AGENT,
  PLUGIN_DIR,
  PLUGIN_NAME,
  PLUGIN_REPOSITORY,
  PLUGIN_ROOT,
  personSkills,
  pluginFiles,
  repositoryUrl,
  SKILLS_DIR,
} from '../../../mcp/channels.js';
import { PROMPTS } from '../../../mcp/prompts.js';
import { guideMarkdown, RESOURCES } from '../../../mcp/resources.js';
import { INSTRUCTIONS } from '../../../mcp/server.js';
import { RUN_TOOLS, TOOLS } from '../../../mcp/tools.js';
import { loadHook } from '../../helpers/hook.js';

const root = resolve(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const pkg = JSON.parse(read('package.json'));
const queries = read('docs/QUERY.md');
const facts = {
  name: pkg.name,
  version: pkg.version,
  description: pkg.description,
  author: pkg.author,
  license: pkg.license,
  homepage: pkg.homepage,
  repository: pkg.repository.url,
  keywords: pkg.keywords,
};
const files = pluginFiles(facts, queries);
const file = (path: string) => {
  const found = files.find((candidate) => candidate.path === path);
  if (found === undefined) throw new Error(`The plugin has no file ${path}.`);
  return found.content;
};
const { LIMIT_MS, RESUME } = await loadHook();
const skill = (name: string) => file(`${PLUGIN_DIR}/skills/${name}/SKILL.md`);

/**
 * The agreement as a channel carries it: the ten numbered lines from its first rule. It fails
 * when the channel has no copy, or more than one.
 */
function agreementIn(text: string): string {
  const first = '1. Start with `clara_project`';
  const lines = text.split('\n');
  const starts = lines.flatMap((line, index) => (line.startsWith(first) ? [index] : []));
  expect(starts, 'one copy of the agreement').toHaveLength(1);
  const at = starts[0] ?? 0;
  return lines.slice(at, at + WORKING_AGREEMENT.length).join('\n');
}

/** A Markdown file's front matter, parsed, and the text after it. */
function frontMatter(text: string): { fields: Record<string, unknown>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (match === null) throw new Error('No front matter.');
  return { fields: parse(match[1] ?? ''), body: match[2] ?? '' };
}

describe('the working agreement in every channel', () => {
  const channels: [channel: string, text: string][] = [
    ['the MCP instructions', INSTRUCTIONS],
    ['the guide resource, clara://guide', guideMarkdown()],
    ['the main skill as generated', skill(MAIN_SKILL)],
    ['the main skill as committed', read(`${PLUGIN_DIR}/skills/${MAIN_SKILL}/SKILL.md`)],
    ['the main skill for skills.sh', read(`${SKILLS_DIR}/${MAIN_SKILL}/SKILL.md`)],
    ['the AGENTS.md block', agentsBlock()],
  ];

  it.each(channels)('%s carries the one text, word for word', (_, text) => {
    expect(agreementIn(text)).toBe(agreementMarkdown());
  });

  it('notices a channel whose copy differs by one word', () => {
    const edited = INSTRUCTIONS.replace('Never guess.', 'Guess if you must.');
    expect(edited).not.toBe(INSTRUCTIONS);
    expect(agreementIn(edited)).not.toBe(agreementMarkdown());
  });

  it('is in no skill a person starts, which point to it instead', () => {
    for (const { name } of personSkills()) {
      expect(skill(name)).not.toContain('1. Start with `clara_project`');
    }
    expect(skill('next')).toContain('by the working agreement');
  });
});

describe('the plugin', () => {
  // A run's server has clara_permission too, and the tools reference says when it is there.
  const tools = new Set([...TOOLS, ...RUN_TOOLS].map((tool) => tool.name));
  const uris = new Set<string>(RESOURCES.map((resource) => resource.uri));

  it('is the files that are committed, so the docs gate holds them to their sources', () => {
    for (const { path, content } of files) expect(read(path), path).toBe(content);
  });

  it('names only tools and resources the server has, in every skill and reference', () => {
    const texts = files.filter((candidate) => candidate.path.endsWith('.md'));
    expect(texts.length).toBeGreaterThanOrEqual(7);
    for (const { path, content } of texts) {
      for (const name of content.match(/\bclara_[a-z_]+/g) ?? []) {
        expect(tools.has(name), `${path} names ${name}`).toBe(true);
      }
      for (const uri of content.match(/clara:\/\/[a-z]+/g) ?? []) {
        expect(uris.has(uri) || uri === 'clara://ticket', `${path} names ${uri}`).toBe(true);
      }
    }
    // The tools reference has a section for every tool, so a skill can always point to it.
    const reference = file(`${PLUGIN_DIR}/skills/${MAIN_SKILL}/tools.md`);
    for (const name of tools) expect(reference).toContain(`\n## ${name}\n`);
  });

  it('gives the main skill a name and a description an agent can match on, in the shared skill format', () => {
    const { fields, body } = frontMatter(skill(MAIN_SKILL));
    expect(fields.name).toBe(MAIN_SKILL);
    expect(fields.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(typeof fields.description).toBe('string');
    const description = String(fields.description);
    expect(description.length).toBeLessThanOrEqual(1024);
    for (const word of ['.clara', 'tickets', 'clara_*']) expect(description).toContain(word);
    expect(fields['disable-model-invocation']).toBeUndefined();
    // Its sibling files are linked by name, so an agent can open them.
    for (const sibling of mainSkillFiles(queries)) {
      if (sibling.path !== 'SKILL.md') expect(body).toContain(`](${sibling.path})`);
    }
    expect(file(`${PLUGIN_DIR}/skills/${MAIN_SKILL}/queries.md`)).toBe(queries);
  });

  it('has the four skills a person starts, each kept out of the agent’s own choosing', () => {
    expect(personSkills().map((s) => s.name)).toEqual(['plan', 'next', 'standup', 'review']);
    for (const { name, description } of personSkills()) {
      const { fields, body } = frontMatter(skill(name));
      expect(fields['disable-model-invocation'], name).toBe(true);
      expect(fields.description).toBe(description);
      expect(body.trim().length).toBeGreaterThan(100);
    }
  });

  it('builds plan, standup and review from the MCP prompts, with what the person typed in place', () => {
    for (const name of ['plan', 'standup', 'review']) {
      const prompt = PROMPTS.find((candidate) => candidate.name === name);
      expect(prompt).toBeDefined();
      // Past the opening line, a skill is its prompt's text word for word.
      const text = prompt?.text({ goal: '$ARGUMENTS', id: '$ARGUMENTS' }) ?? '';
      const rest = text.split('\n').slice(1).join('\n');
      expect(skill(name)).toContain(rest);
      expect(frontMatter(skill(name)).fields.description).toBe(prompt?.description);
    }
    for (const name of ['plan', 'review']) {
      expect(skill(name)).toContain('$ARGUMENTS');
      expect(frontMatter(skill(name)).fields['argument-hint']).toBeTypeOf('string');
    }
  });

  it('says in each manifest what package.json says', () => {
    const plugin = JSON.parse(file(`${PLUGIN_DIR}/.claude-plugin/plugin.json`));
    expect(plugin).toMatchObject({
      name: PLUGIN_NAME,
      version: pkg.version,
      author: { name: pkg.author },
      license: pkg.license,
      homepage: pkg.homepage,
      repository: 'https://github.com/sherwinvishesh/clara',
    });
    expect(plugin.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(plugin.name.startsWith('claude-')).toBe(false);

    const market = JSON.parse(file('.claude-plugin/marketplace.json'));
    expect(market.name).toBe(PLUGIN_NAME);
    expect(market.owner).toEqual({ name: pkg.author });
    expect(market.plugins).toEqual([expect.objectContaining({ name: PLUGIN_NAME })]);
    // The marketplace's source is the folder that holds the plugin's manifest.
    expect(market.plugins[0].source).toBe(`./${PLUGIN_DIR}`);
    expect(files.some((f) => f.path === `${PLUGIN_DIR}/.claude-plugin/plugin.json`)).toBe(true);
    // npm publishes both, so a plugin installed from the package finds them.
    expect(pkg.files).toEqual(expect.arrayContaining([PLUGIN_DIR, '.claude-plugin']));
  });

  it('starts the server and the hook through npx, by the package name, as agent:claude', () => {
    // npx looks the package up from the plugin's own folder, not the repository that is open
    // (test/security/launcher.test.ts).
    const mcp = JSON.parse(file(`${PLUGIN_DIR}/.mcp.json`));
    expect(mcp).toEqual({
      mcpServers: {
        clara: {
          command: 'npx',
          args: ['-y', '--prefix', PLUGIN_ROOT, pkg.name, 'mcp', '--as', PLUGIN_AGENT],
        },
      },
    });
    expect(RESUME).toEqual(['resume', '--quiet', '--as', PLUGIN_AGENT]);
  });

  it('runs its hook when a session starts, resumes, is cleared or compacted, and gives it time', () => {
    const { hooks } = JSON.parse(file(`${PLUGIN_DIR}/hooks/hooks.json`));
    expect(Object.keys(hooks)).toEqual(['SessionStart']);
    const [group] = hooks.SessionStart;
    expect(group.matcher.split('|').sort()).toEqual(['clear', 'compact', 'resume', 'startup']);
    expect(group.hooks).toEqual([
      {
        type: 'command',
        command: 'node',
        args: [`${PLUGIN_ROOT}/${HOOK_SCRIPT}`, 'npx', '-y', '--prefix', PLUGIN_ROOT, pkg.name],
        timeout: HOOK_TIMEOUT_SECONDS,
      },
    ]);
    expect(read(`${PLUGIN_DIR}/${HOOK_SCRIPT}`)).toContain('export function hasBoard');
    // The script gives up on Clara before Claude Code gives up on the script.
    expect(LIMIT_MS).toBeLessThan(HOOK_TIMEOUT_SECONDS * 1000);
  });

  it('keeps the same main skill for skills.sh, beside the plugin and alone', () => {
    for (const sibling of mainSkillFiles(queries)) {
      expect(file(`${SKILLS_DIR}/${MAIN_SKILL}/${sibling.path}`), sibling.path).toBe(
        file(`${PLUGIN_DIR}/skills/${MAIN_SKILL}/${sibling.path}`),
      );
    }
    // Only the main skill: the four a person starts need the plugin's `/clara:` prefix.
    expect(files.filter((f) => f.path.startsWith(`${SKILLS_DIR}/`))).toHaveLength(
      mainSkillFiles(queries).length,
    );
  });

  it('tells an agent without the plugin how to install Clara and add its server', () => {
    const text = skill(MAIN_SKILL);
    expect(text).toContain(`npm install -g ${pkg.name}`);
    expect(text).toContain(`npx -y ${pkg.name} <command>`);
    expect(text).toContain(`claude mcp add clara -- npx -y ${pkg.name} mcp --as ${PLUGIN_AGENT}`);
    expect(text).toContain(`/plugin marketplace add ${PLUGIN_REPOSITORY}`);
    expect(text).toContain(`/plugin install ${PLUGIN_NAME}@${PLUGIN_NAME}`);
    // The marketplace named is this repository, as package.json gives it.
    expect(`https://github.com/${PLUGIN_REPOSITORY}`).toBe(repositoryUrl(pkg.repository.url));
    // Installing waits for the person's yes.
    expect(text).toContain('Install nothing they did not agree to.');
  });

  it('gives every agent the planning flow and the brain’s conventions', () => {
    for (const text of [guideMarkdown(), skill(MAIN_SKILL)]) {
      expect(text).toContain('## Planning the work');
      expect(text).toContain('## The second brain');
      for (const folder of [
        'phases/',
        'people/',
        'conversations/',
        'docs/decisions/',
        'playbooks/',
      ])
        expect(text).toContain(`\`${folder}\``);
      expect(text).toContain('`refine: true`');
      expect(text).toContain('`clara start <id>`');
      expect(text).toContain('`.gitignore` only when the person asks');
    }
  });

  it('writes the web address of the repository from the form npm keeps', () => {
    expect(repositoryUrl('git+https://github.com/sherwinvishesh/clara.git')).toBe(
      'https://github.com/sherwinvishesh/clara',
    );
    expect(repositoryUrl('https://example.org/clara')).toBe('https://example.org/clara');
  });
});

describe('the AGENTS.md block', () => {
  it('is fenced by its own two marker lines, with neither inside it', () => {
    const lines = agentsBlock().split('\n');
    expect(lines[0]).toBe(BLOCK_BEGIN);
    expect(lines.at(-1)).toBe(BLOCK_END);
    const inner = lines.slice(1, -1).join('\n');
    expect(inner).not.toContain('clara:begin');
    expect(inner).not.toContain('clara:end');
  });

  it('says how to reach the tools, by the package name it is given', () => {
    const block = agentsBlock('clara-project-management');
    expect(block).toContain('`clara-project-management mcp`');
    expect(block).toContain('`npx -y clara-project-management help`');
    expect(block).toContain('`clara_project`');
  });
});
