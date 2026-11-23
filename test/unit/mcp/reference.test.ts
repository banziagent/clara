/**
 * `docs/MCP.md` is built from what the server is built from. These tests hold it to the server:
 * every tool with every field a client sees, every resource, every prompt with its arguments,
 * and the instructions word for word. The docs gate then fails on a copy that has gone stale.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { anchor, prose } from '../../../cli/reference.js';
import { PROMPTS } from '../../../mcp/prompts.js';
import { mcpReference, typeOf } from '../../../mcp/reference.js';
import { RESOURCES } from '../../../mcp/resources.js';
import { advertisedInput, INSTRUCTIONS } from '../../../mcp/server.js';
import { RUN_TOOLS, TOOLS } from '../../../mcp/tools.js';
import { tempDir } from '../../helpers/tmp.js';

const doc = mcpReference();
const lines = doc.split('\n');

/** The section under one heading, up to the next heading of any level. */
function section(heading: string): string {
  const start = lines.indexOf(heading);
  if (start === -1) return '';
  const end = lines.findIndex((line, index) => index > start && line.startsWith('#'));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

describe('the MCP reference', () => {
  it('is the same text every time, ending in one line feed with no trailing spaces', () => {
    expect(mcpReference()).toBe(doc);
    expect(doc.endsWith('\n')).toBe(true);
    expect(doc.endsWith('\n\n')).toBe(false);
    expect(lines.filter((line) => / +$/.test(line))).toEqual([]);
  });

  it('has a section for every tool, with every field a client sees but actor', () => {
    const described = lines
      .filter((line) => line.startsWith('### clara_'))
      .map((line) => line.slice('### '.length));
    // The tools of a run follow the others, under "Inside a run".
    expect(described).toEqual([...TOOLS, ...RUN_TOOLS].map((tool) => tool.name));
    for (const tool of [...TOOLS, ...RUN_TOOLS]) {
      const text = section(`### ${tool.name}`);
      const input = advertisedInput(tool);
      const required = new Set(input.required ?? []);
      for (const field of Object.keys(input.properties ?? {})) {
        if (field === 'actor') continue;
        const needed = required.has(field) ? 'yes' : '';
        expect(text, `${tool.name}.${field}`).toMatch(
          new RegExp(`^\\| \`${field}\` \\| [^|]+ \\| ${needed} \\|`, 'm'),
        );
      }
      expect(text).toContain(tool.operations.map((op) => `\`${op.name}\``).join(', '));
    }
    expect(doc).toContain('Every tool takes `actor` besides the fields below');
  });

  it('lists every resource and every prompt with its arguments', () => {
    for (const resource of RESOURCES) {
      expect(doc).toContain(`| \`${resource.uri}\` | ${resource.title} |`);
    }
    const prompts = lines
      .filter((line) => /^### [a-z]+$/.test(line))
      .map((line) => line.slice('### '.length));
    expect(prompts).toEqual(PROMPTS.map((prompt) => prompt.name));
    for (const prompt of PROMPTS) {
      const text = section(`### ${prompt.name}`);
      expect(text).toContain(prompt.description);
      const args = prompt.args === undefined ? {} : z.toJSONSchema(prompt.args).properties;
      for (const arg of Object.keys(args ?? {})) expect(text).toMatch(`| \`${arg}\` |`);
      if (prompt.args === undefined) expect(text).toContain('It takes no arguments.');
    }
  });

  it('quotes the instructions word for word', () => {
    const quoted = section('## Instructions')
      .split('\n')
      .filter((line) => line.startsWith('>'))
      .map((line) => line.replace(/^> ?/, ''))
      .join('\n');
    expect(quoted).toBe(INSTRUCTIONS.split('\n').map(prose).join('\n'));
  });

  it('links only to headings it has, and no two headings share an anchor', () => {
    const anchors = lines
      .filter((line) => /^#{1,6} /.test(line))
      .map((line) => anchor(line.replace(/^#+ /, '')));
    expect(new Set(anchors).size).toBe(anchors.length);
    const links = [...doc.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1]);
    // One to each tool in the table, and one to "Inside a run".
    expect(links.length).toBe(TOOLS.length + 1);
    for (const link of links) expect(anchors).toContain(link);
  });

  it('keeps every table row on one line with the cells it declares', () => {
    let header = 0;
    for (const line of lines) {
      if (!line.startsWith('| ')) {
        header = 0;
        continue;
      }
      const cells = line.replaceAll('\\|', '').split('|').length - 2;
      if (header === 0) header = cells;
      expect(cells, line).toBe(header);
    }
  });
});

describe('typeOf', () => {
  it('says what a field takes in words', () => {
    expect(typeOf({ type: 'string', maxLength: 40 })).toBe('string, up to 40 characters');
    expect(typeOf({ type: 'integer', minimum: 1, maximum: 50 })).toBe('whole number from 1 to 50');
    expect(typeOf({ type: 'number', minimum: 0 })).toBe('number of at least 0');
    expect(typeOf({ type: 'number', maximum: 9 })).toBe('number of at most 9');
    expect(typeOf({ type: 'boolean' })).toBe('true or false');
    expect(typeOf({ enum: ['todo'] })).toBe('`todo`');
    expect(typeOf({ type: 'string', enum: ['a', 'b'] })).toBe('one of `a`, `b`');
    expect(typeOf({ anyOf: [{ type: 'number' }, { type: 'null' }] })).toBe('number, or `null`');
    expect(typeOf({ type: 'array', items: { type: 'string' }, maxItems: 5 })).toBe(
      'list of strings; up to 5',
    );
    expect(typeOf({ type: 'array', items: { type: 'integer' } })).toBe('list of whole number');
    expect(typeOf({ type: 'object' })).toBe('object');
    expect(typeOf({})).toBe('any value');
  });
});

describe('field descriptions over MCP', () => {
  it('say what a value means, never how the command line spells it', () => {
    for (const tool of TOOLS) {
      for (const [field, schema] of Object.entries(advertisedInput(tool).properties ?? {})) {
        const text = String(schema.description ?? '');
        expect(text, `${tool.name}.${field}`).not.toMatch(
          /none clears|separated by commas|--[a-z]/,
        );
      }
    }
  });
});

describe('the docs gate', () => {
  const script = resolve(import.meta.dirname, '../../../scripts/docs.mjs');
  const gate = (root: string, ...args: string[]) =>
    spawnSync(process.execPath, [script, '--root', root, ...args], { encoding: 'utf8' });

  // Five runs of the script, each loading the library from source: on a Windows runner that
  // has taken longer than 30 seconds.
  it('fails on a stale copy of docs/MCP.md, and passes once it is written', () => {
    const root = tempDir('clara-docs-');
    mkdirSync(join(root, 'docs'));
    execFileSync(process.execPath, [script, '--root', root]);
    expect(gate(root, '--check').status).toBe(0);

    const count = `${TOOLS.length} tools`;
    expect(doc).toContain(count);
    writeFileSync(join(root, 'docs', 'MCP.md'), doc.replace(count, `${TOOLS.length + 1} tools`));
    const stale = gate(root, '--check');
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain('Out of date: docs/MCP.md.');
    // The check changes nothing.
    expect(readFileSync(join(root, 'docs', 'MCP.md'), 'utf8')).toContain(
      `${TOOLS.length + 1} tools`,
    );

    expect(gate(root).status).toBe(0);
    expect(gate(root, '--check').status).toBe(0);
  }, 120_000);

  it('writes the plugin too, and fails on a skill file it does not write', () => {
    const root = tempDir('clara-docs-');
    mkdirSync(join(root, 'docs'));
    execFileSync(process.execPath, [script, '--root', root]);
    expect(readFileSync(join(root, 'plugin/skills/clara/SKILL.md'), 'utf8')).toContain(
      '# Working on a Clara board',
    );
    expect(gate(root, '--check').status).toBe(0);

    mkdirSync(join(root, 'plugin/skills/triage'));
    writeFileSync(join(root, 'plugin/skills/triage/SKILL.md'), '---\ndescription: old\n---\n');
    const stray = gate(root, '--check');
    expect(stray.status).toBe(1);
    expect(stray.stderr).toContain('Not generated, so remove: plugin/skills/triage/SKILL.md.');
    // Writing does not remove it either: deleting a file is left to a person.
    expect(gate(root).status).toBe(1);
    // It runs the docs script four times; on Windows under coverage that takes 21 to 29 s, so
    // it has the same room as the test above.
  }, 120_000);
});
