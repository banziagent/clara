/**
 * A question a dispatched run puts to a person (D8, D-107): its agent wants to use a tool its
 * permission rules do not allow, and waits while a person allows it or denies it. Like the
 * run, it is local state, not a file format: it lives in `.clara/.local/asks/<run>/`, on the
 * machine running the run, and is kept with its answer once it has one.
 */
import { z } from 'zod';
import { ULID } from '../env.js';
import { actorSchema, ticketIdSchema, timestampSchema } from './schemas.js';

/** How long an agent waits for an answer before it is denied. */
export const ASK_MINUTES = 10;

/** The most questions one run may have waiting; another is denied at once. */
export const MAX_WAITING_ASKS = 3;

/** How much of what the agent wants to do is kept, as JSON text. */
export const ASK_INPUT_CHARS = 4000;

export const ASKS_PREFIX = 'asks';
export const askKey = (run: string, id: string) => `${ASKS_PREFIX}/${run}/${id}.json`;
export const runAsksPrefix = (run: string) => `${ASKS_PREFIX}/${run}`;

export const askAnswerSchema = z.strictObject({
  allow: z.boolean(),
  /** A person, or `system` when no one answered in time or the run ended first. */
  by: actorSchema,
  at: timestampSchema,
  note: z.string().max(2000).nullable(),
});

export const askSchema = z.strictObject({
  v: z.literal(1),
  id: z.string().regex(ULID, 'must be a ULID'),
  run: z.string().regex(ULID, 'must be a ULID'),
  ticket: ticketIdSchema,
  /** `agent:claude`. */
  agent: actorSchema,
  /** The tool the agent wants to use: `Bash`, `WebFetch`, `mcp__github__create_issue`. */
  tool: z.string().min(1).max(200),
  /** What it wants to do with it, as JSON text, cut to ASK_INPUT_CHARS. */
  input: z.string().max(ASK_INPUT_CHARS + 1),
  asked: timestampSchema,
  /** Until it is answered: null. */
  answer: askAnswerSchema.nullable(),
});

export type Ask = z.infer<typeof askSchema>;
export type AskAnswer = z.infer<typeof askAnswerSchema>;

/** An ask from its JSON, or `undefined` when it cannot be read as one. */
export function parseAsk(text: string): Ask | undefined {
  try {
    const parsed = askSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What the agent wants to do with a tool, as JSON text a person can read, passed through
 * `mask` (secrets out) before it is cut to size, so the cut never leaves half a secret.
 */
export function askInput(input: unknown, mask: (text: string) => string): string {
  let text: string;
  try {
    text = JSON.stringify(input ?? {}) ?? '{}';
  } catch {
    text = '{}';
  }
  const masked = mask(text);
  return masked.length > ASK_INPUT_CHARS ? `${masked.slice(0, ASK_INPUT_CHARS)}…` : masked;
}

/** The fields that say most about a tool call, in the order they are looked for. */
const TELLING = ['command', 'file_path', 'path', 'url', 'pattern', 'query'];

/**
 * The ask on one line, for a person deciding: `Bash: npm install left-pad`. The text is the
 * agent's own, so the caller fences it or keeps it to one visible line before showing it.
 */
export function askSummary(ask: Pick<Ask, 'tool' | 'input'>): string {
  let fields: Record<string, unknown> | undefined;
  try {
    const value: unknown = JSON.parse(ask.input);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      fields = value as Record<string, unknown>;
    }
  } catch {
    // Cut short when it was stored: shown as it is.
  }
  const telling = TELLING.map((name) => fields?.[name]).find((value) => typeof value === 'string');
  const what = typeof telling === 'string' ? telling : ask.input;
  const line = what.replace(/\s+/g, ' ').trim();
  return `${ask.tool}: ${line.length > 300 ? `${line.slice(0, 300)}…` : line}`;
}
