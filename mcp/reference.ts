/**
 * `docs/MCP.md`, the MCP reference, as Markdown. It is built from what the server is built
 * from: the tools with the input a client sees, the resources, the prompts and the
 * instructions. `npm run docs` writes it, and the docs gate fails when the file in the
 * repository differs, so the reference cannot describe a tool, field or prompt that does not
 * exist.
 */
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { anchor, cell, prose } from '../cli/reference.js';
import { PROMPTS, type PromptSpec } from './prompts.js';
import { RESOURCES } from './resources.js';
import { ACTOR_FIELD, advertisedInput, INSTRUCTIONS } from './server.js';
import { LIST_LIMIT, RUN_TOOLS, readsOnly, TOOLS, type ToolSpec } from './tools.js';

type Schema = Record<string, unknown>;

function code(value: unknown): string {
  return `\`${typeof value === 'string' ? value : JSON.stringify(value)}\``;
}

function range(low: unknown, high: unknown): string {
  if (typeof low === 'number' && typeof high === 'number') return ` from ${low} to ${high}`;
  if (typeof low === 'number') return ` of at least ${low}`;
  if (typeof high === 'number') return ` of at most ${high}`;
  return '';
}

/** What a field takes, in words: `string, up to 200 characters`, `list of strings`. */
export function typeOf(schema: Schema): string {
  if (Array.isArray(schema.anyOf)) return schema.anyOf.map((part) => typeOf(part)).join(', or ');
  if (Array.isArray(schema.enum)) {
    return schema.enum.length === 1
      ? code(schema.enum[0])
      : `one of ${schema.enum.map(code).join(', ')}`;
  }
  switch (schema.type) {
    case 'null':
      return '`null`';
    case 'string': {
      const most = schema.maxLength;
      return `string${typeof most === 'number' ? `, up to ${most} characters` : ''}`;
    }
    case 'integer':
      return `whole number${range(schema.minimum, schema.maximum)}`;
    case 'number':
      return `number${range(schema.minimum, schema.maximum)}`;
    case 'boolean':
      return 'true or false';
    case 'array': {
      const items = typeof schema.items === 'object' ? typeOf(schema.items as Schema) : 'value';
      const most = schema.maxItems;
      return `list of ${items.startsWith('string') ? `strings${items.slice('string'.length)}` : items}${typeof most === 'number' ? `; up to ${most}` : ''}`;
    }
    case 'object':
      return 'object';
    default:
      return 'any value';
  }
}

/** One row of a field table: name, what it takes, whether it is needed, what it is for. */
function fieldRow(name: string, schema: Schema, required: boolean): string {
  const description = typeof schema.description === 'string' ? schema.description : '';
  const notes = [description];
  // An empty default is the same as leaving the field out, and some descriptions say it.
  const empty = schema.default === '' || isDeepStrictEqual(schema.default, []);
  if (schema.default !== undefined && !empty && !description.includes('Default')) {
    notes.push(`Default ${code(schema.default)}.`);
  }
  return `| \`${name}\` | ${cell(typeOf(schema))} | ${required ? 'yes' : ''} | ${cell(notes.filter((note) => note !== '').join(' '))} |`;
}

function fieldTable(schema: { properties?: Record<string, Schema>; required?: string[] }) {
  const fields = Object.entries(schema.properties ?? {});
  if (fields.length === 0) return ['It takes nothing but `actor`.'];
  const required = new Set(schema.required ?? []);
  return [
    '| Field | Takes | Needed | What it is |',
    '| --- | --- | --- | --- |',
    ...fields.map(([name, field]) => fieldRow(name, field, required.has(name))),
  ];
}

function toolSection(tool: ToolSpec, level = '###'): string[] {
  const { actor: _, ...properties } = advertisedInput(tool).properties ?? {};
  const input = { ...advertisedInput(tool), properties };
  return [
    `${level} ${tool.name}`,
    '',
    prose(tool.description),
    '',
    readsOnly(tool)
      ? 'Reads only: annotated `readOnlyHint`.'
      : tool.inRun === true
        ? 'Leaves the board as it is: the question and its answer are kept with the run, on the machine running it.'
        : tool.replaces === undefined
          ? 'Changes the board; deletes nothing.'
          : `Changes the board and writes over ${tool.replaces}: annotated \`destructiveHint\`. It deletes no ticket, comment or event.`,
    '',
    ...fieldTable(input),
    '',
    `Runs ${tool.operations.map((op) => `\`${op.name}\``).join(', ')}.`,
  ];
}

function promptSection(prompt: PromptSpec): string[] {
  const lines = [`### ${prompt.name}`, '', `**${prompt.title}.** ${prose(prompt.description)}`];
  if (prompt.args === undefined) {
    lines.push('', 'It takes no arguments.');
  } else {
    const schema = z.toJSONSchema(prompt.args, { io: 'input' }) as {
      properties?: Record<string, Schema>;
      required?: string[];
    };
    const required = new Set(schema.required ?? []);
    lines.push(
      '',
      '| Argument | Needed | What it is |',
      '| --- | --- | --- |',
      ...Object.entries(schema.properties ?? {}).map(
        ([name, field]) =>
          `| \`${name}\` | ${required.has(name) ? 'yes' : ''} | ${cell(String(field.description ?? ''))} |`,
      ),
    );
  }
  return lines;
}

/**
 * Every tool and each field it takes, for an agent to read beside the skill: the tool
 * sections of the MCP reference, one level up.
 */
export function toolsReference(): string {
  const lines = [
    '# The clara_* tools',
    '',
    `Every tool takes \`actor\` besides the fields below: ${prose(ACTOR_FIELD)}`,
    '',
    'A refusal comes back as a tool error whose text starts with its code, such as `CLAIM_DEPENDENCY:`, and says what to do next. No tool deletes a ticket, a comment or an event; `clara_update` and `clara_checkpoint` write over the text they are given, and `clara_brain` over a note it writes whole.',
  ];
  for (const tool of TOOLS) lines.push('', ...toolSection(tool, '##'));
  lines.push('', INSIDE_A_RUN);
  for (const tool of RUN_TOOLS) lines.push('', ...toolSection(tool, '##'));
  lines.push('');
  return lines.join('\n');
}

/** What an agent in a run Clara started is offered besides (D-107). */
const INSIDE_A_RUN = `In a run Clara started (\`clara start\`, \`clara work\`), the server also offers ${RUN_TOOLS.map((tool) => `\`${tool.name}\``).join(', ')}: the approval bridge, which your agent CLI calls when its rules do not decide whether you may use a tool. You need not call it yourself.`;

/** The whole reference, ending in one line feed. */
export function mcpReference(): string {
  const toolLinks = TOOLS.map((tool) => `[\`${tool.name}\`](#${anchor(tool.name)})`);
  const lines = [
    '# MCP reference',
    '',
    '<!-- Generated by `npm run docs` from mcp/tools.ts, mcp/resources.ts, mcp/prompts.ts,',
    '     mcp/server.ts and the operations registry. Edit those, not this file; the docs gate',
    '     fails when it is stale. -->',
    '',
    '`clara mcp` serves the board to a coding agent over the [Model Context Protocol](https://modelcontextprotocol.io), on standard input and output. The agent starts it in the repository, in any folder below it, or in a git worktree of it. Standard output carries the protocol and nothing else; anything for a person goes to standard error.',
    '',
    `It offers ${TOOLS.length} tools (and ${RUN_TOOLS.length} more [inside a run](#inside-a-run)), ${RESOURCES.length} resources and ${PROMPTS.length} prompts, and gives every agent the working agreement when it connects.`,
    '',
    '## Who the agent is',
    '',
    "Everything that arrives over MCP is an agent, and acts as `agent:<name>`; nothing said over MCP can act as a person. The name comes, in order, from `clara mcp --as agent:<name>` or `CLARA_ACTOR` when it names an agent, then the name of a client Clara knows (`claude-code` is `agent:claude`; also Antigravity, Cline, Codex, Copilot, Cursor, Gemini, Goose, opencode and Windsurf), then the name the connection's first call acted as, then the `actor` field of the call, then the name any other client gave, then `agent:mcp`.",
    '',
    "The `actor` field is written by the model, so it never outranks a name set outside it. A server started for one agent, a known client and a connection that has already acted each refuse a call that names another agent: otherwise an agent could approve its own work, or pass as the holder of a ticket, under another agent's name. An agent that needs a second name needs its own server, started with its own `CLARA_ACTOR`.",
    '',
    `Every tool takes \`actor\` besides the fields below: ${prose(ACTOR_FIELD)}`,
    '',
    '## Answers and refusals',
    '',
    `A tool answers in compact text for an agent to read: one line per ticket in a list, the full ticket for one, with what the board says fenced as information, not instructions. Lists stop at ${LIST_LIMIT} tickets and say how many more there are. Warnings follow the answer, one \`Warning:\` line each.`,
    '',
    "When a rule of the board says no, the answer is a tool error (`isError`) whose text starts with the error's code, such as `CLAIM_DEPENDENCY:`, followed by what to do next, with each `clara` command it names written as the tool that does the same. The codes are listed in [CLI.md](CLI.md#error-codes). No tool deletes a ticket, a comment or an event; `clara_update` and `clara_checkpoint` write over the text they are given, and `clara_brain` over a note it writes whole, and say so with `destructiveHint`.",
    '',
    '## Tools',
    '',
    '| Tool | What it does | Reads only |',
    '| --- | --- | --- |',
    ...TOOLS.map(
      (tool, index) =>
        `| ${toolLinks[index]} | ${cell(tool.title)} | ${readsOnly(tool) ? 'yes' : ''} |`,
    ),
  ];
  for (const tool of TOOLS) lines.push('', ...toolSection(tool));

  lines.push(
    '',
    '## Inside a run',
    '',
    "When `clara start` or `clara work` starts an agent, the agent's own `clara mcp` is told the run's id (`CLARA_RUN`) and offers the tools below too. Each acts for that run only: the run comes from the server, never from the model, and a call from any agent but the run's is refused.",
    '',
    '`clara_permission` is the approval bridge (D8). The agent\'s CLI calls it when the run\'s rules do not decide whether the agent may use a tool, such as a shell command outside the project\'s checks. Clara puts the question to a person, who answers with `clara allow` or `clara deny` on the machine running it, and the tool waits up to ten minutes for the answer before it denies. It answers in the JSON the CLI reads, never as a tool error: `{"behavior":"allow"}`, with the input given back as `updatedInput` when it is small enough, or `{"behavior":"deny","message":"..."}`, where a refusal of the board\'s becomes the message.',
  );
  for (const tool of RUN_TOOLS) lines.push('', ...toolSection(tool));

  lines.push(
    '',
    '## Resources',
    '',
    `Each is Markdown (\`text/markdown\`). A client lists the open tickets, best first and at most ${LIST_LIMIT}, for a person to attach.`,
    '',
    '| URI | Title | What it is |',
    '| --- | --- | --- |',
    ...RESOURCES.map(
      (resource) =>
        `| \`${resource.uri}\` | ${cell(resource.title)} | ${cell(resource.description)} |`,
    ),
    '',
    'A ticket that does not exist, or an id that is not one, is refused with a protocol error (`-32602`) whose message starts with the code, such as `NOT_FOUND:`.',
    '',
    '## Prompts',
    '',
    "Each is a request in the person's voice that says which tools to use and what to give back. None reads the board itself, so a prompt never carries stale text: the agent reads the board when it acts.",
  );
  for (const prompt of PROMPTS) lines.push('', ...promptSection(prompt));

  lines.push(
    '',
    '## Instructions',
    '',
    'What the server tells every agent when it connects, word for word:',
    '',
    ...INSTRUCTIONS.split('\n').map((line) => (line === '' ? '>' : `> ${prose(line)}`)),
    '',
  );
  return lines.join('\n');
}
