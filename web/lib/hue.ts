/**
 * An agent's hue comes from its name, so the same agent wears the same colour on every board
 * and every machine (docs/DESIGN.md, "Agent hues"). FNV-1a spreads similar names apart.
 */
export const HUES = 6;

export function hueOf(name: string): number {
  let hash = 0x811c9dc5;
  for (const char of name.toLowerCase()) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash % HUES) + 1;
}
