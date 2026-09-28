/**
 * Wildcard matching without regular expressions. A pattern arrives already cut at its `*`
 * wildcards, so matching is a walk along the text with `indexOf`: no backtracking, and the
 * work grows with the length of the text times the number of parts at worst.
 */

/** True when the parts occur in `text` in this order, with anything before, between and after. */
export function matchesWithin(parts: readonly string[], text: string): boolean {
  let from = 0;
  for (const part of parts) {
    const found = text.indexOf(part, from);
    if (found < 0) return false;
    from = found + part.length;
  }
  return true;
}

/**
 * True when `text` is exactly the parts in this order, with any run of characters where two
 * parts meet. One part means there is no wildcard, so the text must equal it.
 */
export function matchesWhole(parts: readonly string[], text: string): boolean {
  const first = parts[0] as string;
  if (parts.length === 1) return first === text;
  const last = parts[parts.length - 1] as string;
  // The middle parts must fit between the first part and the last one.
  const limit = text.length - last.length;
  if (limit < first.length || !text.startsWith(first) || !text.endsWith(last)) return false;
  let from = first.length;
  for (let index = 1; index < parts.length - 1; index += 1) {
    const part = parts[index] as string;
    const found = text.indexOf(part, from);
    if (found < 0 || found + part.length > limit) return false;
    from = found + part.length;
  }
  return true;
}
