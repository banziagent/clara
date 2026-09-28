/**
 * Small helpers for building the errors the parser returns. Every error points at a span of
 * the source and says in plain words what is wrong.
 */
import type { QueryError, QuerySpan } from './types.js';

/** An error about the span `at`, with the text to use instead when it is known. */
export function problem(at: QuerySpan, message: string, suggestion?: string): QueryError {
  const error: QueryError = { message, position: at.position, length: at.length };
  if (suggestion !== undefined) error.suggestion = suggestion;
  return error;
}

/** True when a reader returned an error instead of what it was reading. */
export function isProblem(value: object): value is QueryError {
  return 'message' in value;
}

/** The user's own text, quoted for a message and cut short when it is long. */
export function shown(text: string): string {
  return text.length > 40 ? `"${text.slice(0, 40)}..."` : `"${text}"`;
}
