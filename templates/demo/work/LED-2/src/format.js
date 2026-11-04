/**
 * Shows cents as an amount people read: 123450 is "$1,234.50", and -307 is "-$3.07". The
 * symbol is the caller's to choose; the grouping is always by thousands with commas.
 */
export function formatCents(cents, { symbol = '$' } = {}) {
  if (!Number.isSafeInteger(cents)) throw new TypeError(`Not a whole number of cents: ${cents}`);
  const sign = cents < 0 ? '-' : '';
  const size = Math.abs(cents);
  const whole = String(Math.floor(size / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = String(size % 100).padStart(2, '0');
  return `${sign}${symbol}${whole}.${fraction}`;
}
