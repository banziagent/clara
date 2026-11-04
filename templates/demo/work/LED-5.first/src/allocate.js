/**
 * Divides `total` cents in proportion to `ratios`, such as [70, 30] for a 70/30 split.
 */
export function allocate(total, ratios) {
  const sum = ratios.reduce((a, b) => a + b, 0);
  return ratios.map((ratio) => Math.round((total * ratio) / sum));
}
