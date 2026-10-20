/**
 * `clara setup <agent>`: what a coding agent needs to work the board, written where that agent
 * reads it. For each agent that is three things: Clara's MCP server in its settings, Clara's
 * skill where it reads skills, and Clara's block, the board and the working agreement, in the
 * instructions file it reads. Each of those files is shared with the agent and with the people
 * who use it, so every change is Clara's entry or Clara's block and nothing else
 * (`config-edit.ts`), the whole run is planned before anything is written, and one file Clara
 * cannot change safely stops it, with the steps to do that file by hand.
 *
 * The paths and formats come from each agent's documentation, recorded in docs/VERIFIED.md.
 * Where a format could not be confirmed, as with Claude Code's user settings, Clara prints the
 * steps instead of guessing.
 */
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  type Stats,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { closest, fail } from '../library/errors.js';
import { PACKAGE_NAME } from '../library/version.js';
import {
  agentsBlock,
  BLOCK_END,
  BLOCK_OPENS,
  GENERATED_NOTE,
  MAIN_SKILL,
  mainSkillFiles,
  PLUGIN_DIR,
  PLUGIN_NAME,
  pluginCommand,
  SETUP_NOTE,
} from '../mcp/channels.js';
import {
  type Edit,
  type Markers,
  outsideBlock,
  readJson,
  setBlock,
  setFields,
  tomlAfterBlock,
  tomlDefines,
  tomlValue,
} from './config-edit.js';
import { table } from './print.js';
import type { Context } from './run.js';
import { noBoard } from './where.js';

/** The agents `clara setup` knows, by the name it is given. */
export const SETUP_AGENTS = [
  'claude',
  'codex',
  'cursor',
  'gemini',
  'antigravity',
  'opencode',
  'copilot',
] as const;
export type SetupAgent = (typeof SETUP_AGENTS)[number];

/** Other names people use for an agent, or its command. */
const ALIASES: Readonly<Record<string, SetupAgent>> = {
  'claude-code': 'claude',
  agy: 'antigravity',
};

/** Where Claude Code finds the Clara plugin: this repository, as a marketplace. */
export const MARKETPLACE = 'sherwinvishesh/Clara';

/** The day each agent's documentation was read for the paths below (docs/VERIFIED.md). */
const DOCUMENTATION_READ = '2026-11-16';

export type SetupScope = 'project' | 'user';

/** One file a setup writes, before it is read. */
interface Target {
  path: string;
  /** The folder the file must stay inside once links are followed. */
  base: string;
  /** What the file gives the agent, for a person. */
  what: string;
  /** The file's new text, from its current text, which is undefined when there is no file. */
  edit: (current: string | undefined) => Edit;
  /** What to do by hand when Clara will not edit the file. */
  manual: string[];
  /** Files shown as one, by the folder they make up: the skill's. */
  folder?: string;
}

/** Where a setup writes, and how to read what is there already. */
interface Place {
  scope: SetupScope;
  /** The repository's root, or the home folder. */
  root: string;
  env: Readonly<Record<string, string | undefined>>;
  read: (path: string) => string | undefined;
}

interface AgentSpec {
  id: SetupAgent;
  name: string;
  /** Tried against the real CLI. Every other agent's files follow only its documentation. */
  tried: boolean;
  files: (place: Place) => Target[];
  /** Said after the files, for each scope. */
  notes?: (place: Place) => string[];
  /** For a scope Clara does not write, the steps to do it by hand, at the place given. */
  manual?: Partial<Record<SetupScope, (place: Place) => string[]>>;
}

// ------------------------------------------------------------------------------------------
// The three things each agent gets
// ------------------------------------------------------------------------------------------

/**
 * How every agent starts Clara's server: `npx -y clara mcp`, as the agent named. A repository's
 * own settings already decide what runs in it, so they keep the plain command, which also runs
 * the version the repository installs. A user's settings start Clara in whatever repository is
 * open, so they look the package up from the home folder, never from that repository.
 */
export function serverCommand(place: Pick<Place, 'scope' | 'root'>, agent?: string): string[] {
  const from = place.scope === 'project' ? undefined : place.root;
  return [
    ...pluginCommand(PACKAGE_NAME, from),
    'mcp',
    ...(agent === undefined ? [] : ['--as', agent]),
  ];
}

const MARKDOWN: Markers = { begin: BLOCK_OPENS, end: BLOCK_END };
const TOML: Markers = { begin: '# clara:begin', end: '# clara:end' };

const BLOCK_WHAT = "Clara's block: the board and the working agreement";

function serverWhat(agent: string | undefined): string {
  return agent === undefined
    ? "Clara's MCP server, which names the agent from its client"
    : `Clara's MCP server, as ${agent}`;
}

/** Clara's block of instructions in a Markdown file. */
function blockTarget(place: Place, path: string): Target {
  return {
    path,
    base: place.root,
    what: BLOCK_WHAT,
    edit: (current) => setBlock(current, agentsBlock(PACKAGE_NAME), MARKDOWN),
    manual: [
      `Keep one \`${BLOCK_OPENS}\` line and one \`${BLOCK_END}\` line after it in ${shown(place, path)}, or take both out, and run this again.`,
    ],
  };
}

/** Clara's server in a JSON settings file, under `key`, with the fields given. */
function jsonTarget(
  place: Place,
  path: string,
  key: readonly string[],
  fields: Record<string, unknown>,
  options: {
    agent?: string;
    keep?: string[];
    check?: (current: string) => string | undefined;
    start?: string;
  } = {},
): Target {
  return {
    path,
    base: place.root,
    what: serverWhat(options.agent),
    edit: (current) => {
      const why = current === undefined ? undefined : options.check?.(current);
      if (why !== undefined) return { ok: false, why };
      return setFields(current ?? options.start, key, fields, options.keep);
    },
    manual: [
      `Add Clara's server to ${shown(place, path)} by hand, at ${key.map((part) => JSON.stringify(part)).join(' › ')}:`,
      `  ${JSON.stringify(fields)}`,
    ],
  };
}

/** Each file of Clara's skill, in a folder of skills. */
function skillTargets(place: Place, skills: string, queries: () => string): Target[] {
  const folder = join(skills, MAIN_SKILL);
  let files: { path: string; content: string }[] | undefined;
  const all = () => {
    files ??= mainSkillFiles(queries(), PACKAGE_NAME, SETUP_NOTE);
    return files;
  };
  return ['SKILL.md', 'tools.md', 'queries.md'].map((name) => ({
    path: join(folder, name),
    base: place.root,
    what: "Clara's skill: the guide, the tools and the query language",
    folder,
    edit: (current) => {
      const content = all().find((file) => file.path === name)?.content ?? '';
      if (current === content) return { ok: true, changed: false, content };
      // The folder is Clara's to rewrite only when its guide says Clara wrote it, or when
      // nothing is there yet. A skill of the same name that a person wrote stays as it is.
      const guide = name === 'SKILL.md' ? current : readIfFile(join(folder, 'SKILL.md'));
      const ours = guide === undefined ? current === undefined : isClaraSkill(guide);
      if (!ours) {
        return {
          ok: false,
          why:
            guide === undefined
              ? 'a file Clara did not write is there, in a folder with no SKILL.md'
              : 'Clara did not write the skill there: its SKILL.md lacks the note `clara setup` leaves',
        };
      }
      return { ok: true, changed: true, content };
    },
    manual: [
      `Clara rewrites a skill folder only when it wrote it. Move or rename ${shown(place, folder)}, and run this again; or give its skill another name.`,
    ],
  }));
}

/**
 * A word as the person's shell reads it back, quoted only when it has to be. On Windows the
 * line goes to PowerShell or cmd: a path keeps its backslashes, and a word with a space is
 * put in double quotes, which a Windows path cannot hold and both shells read as one word.
 * (PowerShell would still expand a `$` inside them; a home folder with one is left to the
 * person.)
 */
export function shellWord(word: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return /^[\w@%+=:,.\\/~-]+$/.test(word) ? word : `"${word}"`;
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
}

/** Whether a skill's guide is one Clara wrote: by `clara setup`, or copied from the plugin. */
function isClaraSkill(guide: string): boolean {
  return guide.split('\n').some((line) => line === SETUP_NOTE || line === GENERATED_NOTE);
}

/** The query guide the skill carries, as the package ships it beside the plugin. */
function packagedQueries(): string {
  const path = join(PLUGIN_DIR, 'skills', MAIN_SKILL, 'queries.md');
  let dir = import.meta.dirname;
  for (;;) {
    try {
      if (statSync(join(dir, 'package.json')).isFile())
        return readFileSync(join(dir, path), 'utf8');
    } catch {
      // Not the package's root, or the package lacks the file: look further up.
    }
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw fail(
    'INTERNAL',
    `This copy of Clara is missing ${path}, which the skill is written from.`,
    'Install Clara again; the package carries the file.',
  );
}

// ------------------------------------------------------------------------------------------
// The agents
// ------------------------------------------------------------------------------------------

/** The folder each agent keeps its user settings in, from the variable that moves it. */
function homeOf(place: Place, variable: string, fallback: string): string {
  const set = place.env[variable];
  return set !== undefined && set !== '' ? resolve(set) : join(place.root, fallback);
}

/** The first of these files that exists, or else the first. */
function firstExisting(place: Place, paths: readonly string[]): string {
  return paths.find((path) => place.read(path) !== undefined) ?? (paths[0] as string);
}

const AGENT_SKILLS = '.agents/skills';

const AGENTS: readonly AgentSpec[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    // Claude Code 2.1.327 started the server this writes to .mcp.json: docs/EVIDENCE/M3.md.
    tried: true,
    files: (place) => {
      const root = place.root;
      // A CLAUDE.md that imports AGENTS.md gets the block from there, so it is written once.
      const claude = place.read(join(root, 'CLAUDE.md'));
      const imports = claude !== undefined && /^@(?:\.\/)?AGENTS\.md\s*$/m.test(claude);
      const [command, ...args] = serverCommand(place);
      return [
        // No --as: Copilot CLI reads .mcp.json too, so the server names the agent from its client.
        jsonTarget(place, join(root, '.mcp.json'), ['mcpServers', PLUGIN_NAME], { command, args }),
        ...skillTargets(place, join(root, '.claude/skills'), packagedQueries),
        blockTarget(place, join(root, imports ? 'AGENTS.md' : 'CLAUDE.md')),
      ];
    },
    notes: () => [
      `Claude Code asks once before it starts a server that .mcp.json names; Clara's is named ${PLUGIN_NAME}.`,
      `The Clara plugin gives Claude Code more: /clara:plan, /clara:next, /clara:standup, /clara:review and a note at the start of each session about the ticket in hand. Install it with \`claude plugin install ${PLUGIN_NAME} --marketplace ${MARKETPLACE}\`.`,
    ],
    manual: {
      user: (place) => [
        "Clara does not write Claude Code's user settings, whose format it has not confirmed. Run one of these yourself:",
        `  claude plugin install ${PLUGIN_NAME} --marketplace ${MARKETPLACE}`,
        '      the plugin: the tools, the working agreement, /clara:plan, /clara:next, /clara:standup, /clara:review and a note at the start of each session',
        `  claude mcp add --scope user ${PLUGIN_NAME} -- ${serverCommand(place, 'agent:claude')
          .map((word) => shellWord(word))
          .join(' ')}`,
        '      the tools and the working agreement only',
      ],
    },
  },
  {
    id: 'codex',
    name: 'Codex',
    tried: false,
    files: (place) => {
      const home =
        place.scope === 'project'
          ? join(place.root, '.codex')
          : homeOf(place, 'CODEX_HOME', '.codex');
      const base = place.scope === 'project' ? place.root : home;
      const config = join(home, 'config.toml');
      const [command, ...args] = serverCommand(place, 'agent:codex');
      const block = [
        `${TOML.begin}. \`clara setup\` rewrites what is between these two lines; edit outside them.`,
        `[mcp_servers.${PLUGIN_NAME}]`,
        `command = ${tomlValue(command as string)}`,
        `args = ${tomlValue(args)}`,
        TOML.end,
      ].join('\n');
      return [
        {
          path: config,
          base,
          what: serverWhat('agent:codex'),
          edit: (current) => {
            const edit = setBlock(current, block, TOML);
            const own =
              current !== undefined &&
              tomlDefines(outsideBlock(current, TOML), `mcp_servers.${PLUGIN_NAME}`);
            if (!edit.ok) return edit;
            if (own) {
              return {
                ok: false,
                why: `it sets mcp_servers.${PLUGIN_NAME} itself, outside Clara's block`,
              };
            }
            if (tomlAfterBlock(edit.content, TOML)) {
              return {
                ok: false,
                why: "a setting follows Clara's block before the next [table], so TOML reads it as part of Clara's table",
              };
            }
            return edit;
          },
          manual: [
            `In ${shown(place, config)}, take out your own mcp_servers.${PLUGIN_NAME} table and move any setting below Clara's block above it; or start Clara there yourself:`,
            ...block
              .split('\n')
              .slice(1, -1)
              .map((line) => `  ${line}`),
          ],
        },
        ...skillTargets(place, join(place.root, AGENT_SKILLS), packagedQueries),
        {
          ...blockTarget(place, join(place.scope === 'project' ? place.root : home, 'AGENTS.md')),
          base,
        },
      ];
    },
    notes: (place) =>
      place.scope === 'project'
        ? [
            'Codex reads .codex/config.toml only in a project you trust, and asks the first time you start it here.',
          ]
        : [],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    tried: false,
    files: (place) => {
      const [command, ...args] = serverCommand(place, 'agent:cursor');
      const targets = [
        jsonTarget(
          place,
          join(place.root, '.cursor/mcp.json'),
          ['mcpServers', PLUGIN_NAME],
          { type: 'stdio', command, args },
          { agent: 'agent:cursor' },
        ),
        ...skillTargets(place, join(place.root, AGENT_SKILLS), packagedQueries),
      ];
      return place.scope === 'project'
        ? [...targets, blockTarget(place, join(place.root, 'AGENTS.md'))]
        : targets;
    },
    notes: (place) =>
      place.scope === 'user'
        ? [
            'Cursor has no instructions file for every project, so the skill and the server carry the working agreement there.',
          ]
        : [],
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    tried: false,
    files: (place) => {
      const [command, ...args] = serverCommand(place, 'agent:gemini');
      return [
        jsonTarget(
          place,
          join(place.root, '.gemini/settings.json'),
          ['mcpServers', PLUGIN_NAME],
          { command, args },
          { agent: 'agent:gemini' },
        ),
        ...skillTargets(place, join(place.root, AGENT_SKILLS), packagedQueries),
        blockTarget(
          place,
          join(place.root, place.scope === 'project' ? 'GEMINI.md' : '.gemini/GEMINI.md'),
        ),
      ];
    },
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    tried: false,
    files: (place) => {
      const [command, ...args] = serverCommand(place, 'agent:antigravity');
      const project = place.scope === 'project';
      return [
        jsonTarget(
          place,
          join(place.root, project ? '.agents/mcp_config.json' : '.gemini/config/mcp_config.json'),
          ['mcpServers', PLUGIN_NAME],
          { command, args },
          { agent: 'agent:antigravity' },
        ),
        ...skillTargets(
          place,
          join(place.root, project ? AGENT_SKILLS : '.gemini/config/skills'),
          packagedQueries,
        ),
        blockTarget(place, join(place.root, project ? 'AGENTS.md' : '.gemini/AGENTS.md')),
      ];
    },
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    tried: false,
    files: (place) => {
      const project = place.scope === 'project';
      const folder = project ? place.root : join(place.root, '.config/opencode');
      const candidates = project
        ? ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']
        : ['opencode.json', 'opencode.jsonc'];
      const config = firstExisting(
        place,
        candidates.map((name) => join(folder, name)),
      );
      return [
        jsonTarget(
          place,
          config,
          ['mcp', 'servers', PLUGIN_NAME],
          { type: 'local', command: serverCommand(place, 'agent:opencode') },
          {
            agent: 'agent:opencode',
            start: '{\n  "$schema": "https://opencode.ai/config.json"\n}\n',
            check: (current) => (olderOpenCode(current) ? OLDER_OPENCODE : undefined),
          },
        ),
        ...skillTargets(place, join(place.root, AGENT_SKILLS), packagedQueries),
        blockTarget(place, join(folder, 'AGENTS.md')),
      ];
    },
  },
  {
    id: 'copilot',
    name: 'Copilot CLI',
    tried: false,
    files: (place) => {
      const project = place.scope === 'project';
      const home = project ? place.root : homeOf(place, 'COPILOT_HOME', '.copilot');
      const config = join(home, project ? '.github/mcp.json' : 'mcp-config.json');
      const [command, ...args] = serverCommand(place, 'agent:copilot');
      return [
        {
          ...jsonTarget(
            place,
            config,
            ['mcpServers', PLUGIN_NAME],
            { type: 'local', command, args, tools: ['*'] },
            {
              agent: 'agent:copilot',
              keep: ['tools'],
              check: (current) => (bareMap(current) ? BARE_MAP : undefined),
            },
          ),
          base: home,
        },
        ...skillTargets(place, join(place.root, AGENT_SKILLS), packagedQueries),
        blockTarget(
          place,
          join(place.root, project ? 'AGENTS.md' : '.copilot/copilot-instructions.md'),
        ),
      ];
    },
    notes: (place) => {
      if (place.scope !== 'project') return [];
      const notes = [
        'Copilot CLI asks whether to trust this folder the first time. In `copilot -p` it skips the servers of a folder it does not trust, unless GITHUB_COPILOT_PROMPT_MODE_WORKSPACE_MCP=true is set.',
      ];
      let claude: unknown;
      try {
        claude = readJson(place.read(join(place.root, '.mcp.json')), ['mcpServers', PLUGIN_NAME]);
      } catch {
        claude = undefined;
      }
      if (claude !== undefined) {
        notes.push(
          'Copilot CLI also reads .mcp.json, which starts Clara for Claude Code, and prefers it to .github/mcp.json. That server names the agent from its client, so Copilot still acts as itself.',
        );
      }
      return notes;
    },
  },
];

const OLDER_OPENCODE =
  'its "mcp" setting lists servers directly under it, the shape OpenCode 2 replaced with "mcp.servers"';

/** Whether an OpenCode config lists its servers in the older shape: `mcp.<name>.command`. */
function olderOpenCode(text: string): boolean {
  let mcp: unknown;
  try {
    mcp = readJson(text, ['mcp']);
  } catch {
    return false; // Not JSON: the edit says so.
  }
  if (typeof mcp !== 'object' || mcp === null) return false;
  return Object.entries(mcp).some(
    ([key, value]) =>
      key !== 'servers' &&
      typeof value === 'object' &&
      value !== null &&
      ('command' in value || 'type' in value || 'url' in value),
  );
}

const BARE_MAP =
  'it lists its servers at the top, without the "mcpServers" key around them, and Clara does not rewrite that shape';

/** Whether a Copilot MCP file is a bare map of servers, which Copilot allows. */
function bareMap(text: string): boolean {
  let root: unknown;
  try {
    root = readJson(text);
  } catch {
    return false;
  }
  if (typeof root !== 'object' || root === null || Array.isArray(root)) return false;
  const keys = Object.keys(root);
  return keys.length > 0 && !keys.includes('mcpServers');
}

/** The agent a name means, or a refusal that suggests the nearest. */
export function findSetupAgent(name: string): AgentSpec {
  const id = ALIASES[name.toLowerCase()] ?? name.toLowerCase();
  const found = AGENTS.find((agent) => agent.id === id);
  if (found !== undefined) return found;
  const near = closest(name, [...SETUP_AGENTS, ...Object.keys(ALIASES)]);
  throw fail(
    'INVALID_INPUT',
    `Clara cannot set up "${name}".`,
    `${near !== undefined ? `Did you mean ${ALIASES[near] ?? near}? ` : ''}It sets up ${SETUP_AGENTS.slice(0, -1).join(', ')} and ${SETUP_AGENTS.at(-1)}.`,
  );
}

// ------------------------------------------------------------------------------------------
// Planning, then writing
// ------------------------------------------------------------------------------------------

export type FileStatus = 'created' | 'updated' | 'unchanged';

interface Planned {
  target: Target;
  status: FileStatus;
  content: string;
  /** Where the write lands once links are followed. */
  real: string;
  mode: number | undefined;
}

interface Problem {
  target: Target;
  why: string;
  /** What to do about it, by hand. */
  steps: string[];
}

function lstatOf(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

/** A path with its links followed, as far as it exists; the rest is joined on as written. */
function realOf(path: string): string {
  let existing = path;
  const rest: string[] = [];
  while (lstatOf(existing) === undefined) {
    const up = dirname(existing);
    if (up === existing) break;
    rest.unshift(basename(existing));
    existing = up;
  }
  try {
    return join(realpathSync(existing), ...rest);
  } catch {
    return path;
  }
}

function inside(folder: string, path: string): boolean {
  const rel = relative(folder, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Where a write to `target` lands, or why it may not: a link out of its folder, or a folder in the way. */
function landing(target: Target): { real: string; stat: Stats | undefined } | { why: string } {
  const real = realOf(target.path);
  if (!inside(realOf(target.base), real)) {
    return { why: `it leads outside ${target.base}, through a link, to ${real}` };
  }
  const stat = lstatOf(real);
  if (stat !== undefined && !stat.isFile())
    return { why: 'it is not a plain file: a folder, a link that leads nowhere, or the like' };
  // The nearest folder that exists must be a folder for the rest to be made under it.
  let up = dirname(real);
  while (lstatOf(up) === undefined && dirname(up) !== up) up = dirname(up);
  if (!lstatOf(up)?.isDirectory())
    return { why: `${up} is in the way: it is a file, where a folder should be` };
  return { real, stat };
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** A file's text, or undefined when it is missing, a folder or cannot be read: for a look, not an edit. */
function readIfFile(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** What a setup would do to each file, or what stops it. Reads, and writes nothing. */
export function planSetup(
  agent: AgentSpec,
  place: Place,
): { planned: Planned[]; problems: Problem[] } {
  const planned: Planned[] = [];
  const problems: Problem[] = [];
  const seen = new Set<string>();
  for (const target of agent.files(place)) {
    if (seen.has(target.path)) continue;
    seen.add(target.path);
    const where = landing(target);
    if ('why' in where) {
      const steps = [
        `Clara writes only plain files inside ${target.base === place.root ? (place.scope === 'project' ? 'the repository' : 'your home folder') : shown(place, target.base)}, and follows no link out of it. Put a plain file at ${shown(place, target.path)}, or set it up by hand.`,
      ];
      problems.push({ target, why: where.why, steps });
      continue;
    }
    let current: string | undefined;
    try {
      current = where.stat === undefined ? undefined : readText(where.real);
    } catch (error) {
      problems.push({
        target,
        why: `it cannot be read (${(error as NodeJS.ErrnoException).code ?? String(error)})`,
        steps: target.manual,
      });
      continue;
    }
    const edit = target.edit(current);
    if (!edit.ok) {
      problems.push({ target, why: edit.why, steps: target.manual });
      continue;
    }
    const status: FileStatus =
      current === undefined ? 'created' : edit.changed ? 'updated' : 'unchanged';
    planned.push({
      target,
      status,
      content: edit.content,
      real: where.real,
      mode: where.stat?.mode,
    });
  }
  return { planned, problems };
}

/** Writes a file whole or not at all: a new file beside it, renamed over it, with its mode kept. */
function writeWhole(path: string, content: string, mode: number | undefined): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = join(dirname(path), `.${basename(path)}.${process.pid}.${Date.now()}.clara-tmp`);
  try {
    writeFileSync(temp, content, { flag: 'wx' });
    if (mode !== undefined) chmodSync(temp, mode & 0o7777);
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

// ------------------------------------------------------------------------------------------
// The command
// ------------------------------------------------------------------------------------------

/** A path as a person reads it: from the repository root, or from the home folder as `~`. */
function shown(place: Place, path: string): string {
  const rel = relative(place.root, path);
  const inRoot = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  const text = inRoot ? rel : path;
  const slashed = text.split(sep).join('/');
  return place.scope === 'user' && inRoot ? `~/${slashed}` : slashed;
}

/** The home folder, from HOME or USERPROFILE. Never guessed: a test without HOME must not reach a real one. */
function homeFolder(env: Readonly<Record<string, string | undefined>>): string {
  const home = env.HOME || env.USERPROFILE;
  if (home === undefined || home === '') {
    throw fail(
      'INVALID_INPUT',
      'Clara cannot tell where your home folder is: neither HOME nor USERPROFILE is set.',
      'Set HOME, or leave out --global to set the agent up for this repository.',
    );
  }
  return resolve(home);
}

export async function runSetup(context: Context, input: Record<string, unknown>): Promise<number> {
  const agent = findSetupAgent(String(input.agent ?? ''));
  const scope: SetupScope = input.global === true ? 'user' : 'project';
  const dryRun = input.dry_run === true;
  const p = context.printer.paint;
  const where = scope === 'project' ? 'in this repository' : 'for your user account';

  const manual = agent.manual?.[scope];
  if (manual !== undefined) {
    const steps = manual({
      scope,
      root: scope === 'project' ? context.place.root : homeFolder(context.io.env),
      env: context.io.env,
      read: readIfFile,
    });
    if (context.globals.json)
      context.json({
        agent: agent.id,
        scope,
        dry_run: dryRun,
        files: [],
        notes: [],
        manual: steps,
      });
    else context.out(steps);
    return 0;
  }

  let root: string;
  if (scope === 'project') {
    if (!context.place.exists) throw noBoard(context.place);
    root = context.place.worktree ?? context.place.root;
  } else {
    root = homeFolder(context.io.env);
  }
  const place: Place = { scope, root, env: context.io.env, read: readIfFile };
  const { planned, problems } = planSetup(agent, place);

  if (problems.length > 0) {
    const lines = problems.map(({ target, why }) => `${shown(place, target.path)}: ${why}.`);
    const steps = problems.flatMap((problem) => problem.steps);
    throw fail(
      'UNSAFE_EDIT',
      `Clara changed nothing, because it cannot safely change ${problems.length === 1 ? 'this file' : 'these files'}:\n${lines.map((line) => `  ${line}`).join('\n')}`,
      `${steps.join('\n')}\nThen run \`clara setup ${agent.id}${scope === 'user' ? ' --global' : ''}\` again, which leaves what you wrote alone.`,
      { files: problems.map(({ target, why }) => ({ path: shown(place, target.path), why })) },
    );
  }

  if (!dryRun) {
    for (const file of planned)
      if (file.status !== 'unchanged') writeWhole(file.real, file.content, file.mode);
  }

  const changed = planned.some((file) => file.status !== 'unchanged');
  const notes = [
    ...(agent.notes?.(place) ?? []),
    ...(agent.tried
      ? []
      : [
          `Experimental: written from ${agent.name}'s documentation, read ${DOCUMENTATION_READ}, and not tested against the real CLI.`,
        ]),
    ...(scope === 'project' && changed && !dryRun
      ? ['Commit these files so everyone who works on the repository gets them.']
      : []),
  ];

  if (context.globals.json) {
    context.json({
      agent: agent.id,
      scope,
      dry_run: dryRun,
      files: planned.map((file) => ({
        path: shown(place, file.target.path),
        status: file.status,
        what: file.target.what,
      })),
      notes,
    });
    return 0;
  }
  if (!changed) {
    context.out([`${agent.name} is already set up ${where}; nothing changed.`]);
    return 0;
  }

  // The skill's files are one line, by their folder.
  const rows: { path: string; status: FileStatus; what: string }[] = [];
  for (const file of planned) {
    const path =
      file.target.folder === undefined
        ? shown(place, file.target.path)
        : `${shown(place, file.target.folder)}/`;
    const row = rows.find((candidate) => candidate.path === path);
    if (row === undefined) rows.push({ path, status: file.status, what: file.target.what });
    else if (row.status !== file.status) row.status = 'updated';
  }
  const verb = (status: FileStatus) =>
    status === 'unchanged'
      ? p.dim('unchanged')
      : dryRun
        ? `would ${status === 'created' ? 'create' : 'update'}`
        : status;
  context.out([
    `${dryRun ? 'Would set up' : 'Set up'} ${agent.name} ${where}:`,
    ...table(
      rows.map((row) => [
        verb(row.status),
        row.path,
        row.status === 'unchanged' ? p.dim(row.what) : row.what,
      ]),
      context.printer.columns - 2,
      2,
    ).map((line) => `  ${line}`),
    ...(notes.length > 0 ? ['', ...notes] : []),
    ...(dryRun ? ['', 'Nothing was written: --dry-run.'] : []),
  ]);
  return 0;
}
