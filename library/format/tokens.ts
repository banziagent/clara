/**
 * A count of tokens as a person reads it (D-176), the same in the terminal and on the board:
 * whole under a thousand, then to one figure after the point while that adds anything: "850",
 * "1.2k", "48k", "3.4M".
 */
export function tokenAmount(count: number): string {
  const short = (value: number, unit: string): string => {
    const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
    return rounded >= 1000 && unit === 'k' ? short(value / 1000, 'M') : `${rounded}${unit}`;
  };
  if (!(count > 0)) return '0';
  if (count < 1000) return String(Math.round(count));
  if (count < 999_500) return short(count / 1000, 'k');
  return short(count / 1_000_000, 'M');
}
