import { addCents } from './arithmetic.js';

function check(total, ratios) {
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new RangeError(`Not an amount to allocate: ${total} cents`);
  }
  if (ratios.length === 0 || !ratios.every((ratio) => Number.isSafeInteger(ratio) && ratio >= 0)) {
    throw new RangeError(`Ratios are whole numbers of zero or more: ${JSON.stringify(ratios)}`);
  }
  const sum = ratios.reduce((a, b) => a + b, 0);
  if (sum === 0) {
    throw new RangeError('The ratios add up to nothing, so there is nothing to divide by.');
  }
  if (!Number.isSafeInteger(sum) || !Number.isSafeInteger(total * Math.max(...ratios))) {
    throw new RangeError('The amount and the ratios are too large to divide exactly.');
  }
  return sum;
}

/**
 * Divides `total` cents in proportion to `ratios`, such as [70, 30] for a 70/30 split, so the
 * parts add up to the total exactly (the largest remainder method). Each part is first rounded
 * down; the cents left over go one each to the parts that lost the most in rounding, and to
 * the first of them on a tie. All of it is integer arithmetic.
 */
export function allocate(total, ratios) {
  const sum = check(total, ratios);
  const parts = ratios.map((ratio, index) => {
    const product = total * ratio;
    const remainder = product % sum;
    return { index, cents: (product - remainder) / sum, remainder };
  });
  let left = total - addCents(...parts.map((part) => part.cents));
  const byRemainder = [...parts].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const part of byRemainder) {
    if (left === 0) break;
    part.cents += 1;
    left -= 1;
  }
  return parts.map((part) => part.cents);
}
