/**
 * One short line for a person about a tool call an agent made: `Bash: npm test`,
 * `Edit library/auth/session.ts`, `clara_checkpoint CLA-12`. Runs show these as the agent
 * works, so they say what was touched and stay short. Agents name their tools differently;
 * the names here are the ones Claude Code uses, and anything else is shown by its name.
 */
import { isAbsolute, relative, sep } from 'node:path';

/** The longest summary, in characters. */
export const SUMMARY_CHARS = 120;

/** `text` on one line, cut to `max` characters with an ellipsis when it was longer. */
export function oneLine(text: string, max = SUMMARY_CHARS): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** A path inside the worktree relative to it, with `/` on every system; any other as it is. */
export function shown(path: string, cwd: string): string {
  if (!isAbsolute(path)) return path;
  const inside = relative(cwd, path);
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) return path;
  return inside.split(sep).join('/');
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

/** What follows the tool's name in its summary, when there is something worth saying. */
function detail(name: string, input: Record<string, unknown>, cwd: string): string | undefined {
  switch (name) {
    case 'Bash':
    case 'PowerShell': {
      const command = text(input.command);
      if (command === undefined) return undefined;
      const [first = '', ...rest] = command.trim().split('\n');
      return `: ${first}${rest.length > 0 ? ' …' : ''}`;
    }
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit': {
      const path = text(input.file_path) ?? text(input.notebook_path);
      return path === undefined ? undefined : ` ${shown(path, cwd)}`;
    }
    case 'Glob':
    case 'Grep': {
      const pattern = text(input.pattern);
      if (pattern === undefined) return undefined;
      const where = text(input.path);
      return ` ${pattern}${where === undefined ? '' : ` in ${shown(where, cwd)}`}`;
    }
    case 'WebFetch':
      return text(input.url) === undefined ? undefined : ` ${input.url}`;
    case 'WebSearch':
      return text(input.query) === undefined ? undefined : ` ${input.query}`;
    case 'Task':
    case 'Agent':
      return text(input.description) === undefined ? undefined : `: ${input.description}`;
    default:
      return undefined;
  }
}

/**
 * The summary of a call to `name` with `input`. `mask` hides secrets, and runs before the cut
 * so a secret cut in half is still found.
 */
export function toolSummary(
  name: string,
  input: unknown,
  context: { cwd: string; mask: (text: string) => string },
): string {
  const args =
    typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  let line: string;
  if (mcp !== null) {
    const [, server, tool] = mcp as unknown as [string, string, string];
    // Clara's own tools read as Clara's commands: `clara_checkpoint CLA-12`.
    const id = text(args.id) ?? text(args.ticket);
    line = server === 'clara' ? `${tool}${id === undefined ? '' : ` ${id}`}` : `${server}: ${tool}`;
  } else {
    line = `${name}${detail(name, args, context.cwd) ?? ''}`;
  }
  return oneLine(context.mask(line));
}
