/**
 * The tokens a Claude Code chat used, read from the transcript Claude Code names to its Stop
 * hook (D-176). Each assistant message in the transcript is a line that carries the model and
 * the usage the API reported for it; one message can be written as several lines, one for each
 * part of it, all with the same id, so the last line of each id counts once. Nothing is guessed:
 * a line that does not read as a message with usage counts for nothing.
 */
import { createReadStream, statSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { type ChatTokens, sumTokens, type TokenCount } from '../library/model/session.js';
import { AGENT_MODEL } from '../library/model/values.js';

/** A transcript longer than this is not read: the hook must end in moments. */
export const TRANSCRIPT_BYTES = 256 * 1024 * 1024;

const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

/** One line's model and usage, or nothing when it is not an assistant message with usage. */
function usageOf(line: string): { id: string; model: string; tokens: TokenCount } | undefined {
  if (!line.includes('"usage"')) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  const message = (parsed as { message?: unknown } | null)?.message as
    | { id?: unknown; model?: unknown; usage?: Record<string, unknown> }
    | undefined;
  if (message === undefined || message === null || typeof message !== 'object') return undefined;
  const { id, model, usage } = message;
  if (typeof id !== 'string' || typeof model !== 'string' || !AGENT_MODEL.test(model)) {
    return undefined;
  }
  if (usage === undefined || usage === null || typeof usage !== 'object') return undefined;
  const tokens = {
    input: count(usage.input_tokens),
    output: count(usage.output_tokens),
    cache_read: count(usage.cache_read_input_tokens),
    cache_write: count(usage.cache_creation_input_tokens),
  };
  return sumTokens(tokens) === 0 ? undefined : { id, model, tokens };
}

/** The totals, by model, of the transcript's lines. */
export function transcriptTokens(lines: Iterable<string>): ChatTokens {
  const messages = new Map<string, { model: string; tokens: TokenCount }>();
  for (const line of lines) {
    const used = usageOf(line);
    if (used !== undefined) messages.set(used.id, used);
  }
  return totals(messages.values());
}

function totals(messages: Iterable<{ model: string; tokens: TokenCount }>): ChatTokens {
  const by: ChatTokens = {};
  for (const { model, tokens } of messages) {
    const sum = by[model] ?? { input: 0, output: 0, cache_read: 0, cache_write: 0 };
    sum.input += tokens.input;
    sum.output += tokens.output;
    sum.cache_read += tokens.cache_read;
    sum.cache_write += tokens.cache_write;
    by[model] = sum;
  }
  return by;
}

/**
 * Reads the transcript at `path`, line by line, when it is one Claude Code would write for the
 * chat: an absolute `.jsonl` path named after the chat's own session id when Clara chose one.
 * Undefined when it is not, or cannot be read.
 */
export async function readTranscriptTokens(
  path: unknown,
  session: string | undefined,
): Promise<ChatTokens | undefined> {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) return undefined;
  const name = basename(path);
  if (session === undefined ? !/^[0-9a-f-]{36}\.jsonl$/u.test(name) : name !== `${session}.jsonl`) {
    return undefined;
  }
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > TRANSCRIPT_BYTES) return undefined;
    const messages = new Map<string, { model: string; tokens: TokenCount }>();
    const lines = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
    for await (const line of lines) {
      const used = usageOf(line);
      if (used !== undefined) messages.set(used.id, used);
    }
    return totals(messages.values());
  } catch {
    return undefined;
  }
}
