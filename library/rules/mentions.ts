/**
 * Rule 13. `@name` in a comment, a question or a review note puts the ticket on that
 * person's "needs you" list. `@agent:claude` names an agent.
 */
import { isAgentName, isPersonName } from '../model/ids.js';

/**
 * An `@` that starts a mention is not glued to a word before it, which keeps e-mail
 * addresses and package names such as `@types/node` from counting.
 */
const MENTION =
  /(^|[^\p{L}\p{N}_@./:-])@(agent:[a-z0-9._-]+|[\p{L}\p{N}._-]+)(?![\p{L}\p{N}]*\/)/gu;

/** The actors a text mentions, each once, in the order they first appear. */
export function mentionsIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(MENTION)) {
    // A name can end a sentence: "ask @sherwin." mentions sherwin.
    const raw = (match[2] as string).replace(/[._-]+$/, '');
    const actor = raw.startsWith('agent:')
      ? isAgentName(raw.slice(6))
        ? raw
        : undefined
      : isPersonName(raw)
        ? raw
        : undefined;
    if (actor !== undefined && !found.includes(actor)) found.push(actor);
  }
  return found;
}

/** True when the text mentions the actor. */
export function mentions(text: string, actor: string): boolean {
  return mentionsIn(text).includes(actor);
}
