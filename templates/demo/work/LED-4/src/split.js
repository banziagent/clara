import { addCents } from './arithmetic.js';

/**
 * Splits `total` cents into `count` shares that differ by at most a cent and add up to the
 * total exactly. When it does not divide evenly, the first shares take the extra cents, one
 * each, so the same bill always splits the same way, and the list's order says who pays more.
 */
export function splitEvenly(total, count) {
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new RangeError(`Not a bill to split: ${total} cents`);
  }
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new RangeError(`A bill is split among at least one person, not ${count}.`);
  }
  const share = Math.floor(total / count);
  const extra = total - share * count;
  return Array.from({ length: count }, (_, index) => share + (index < extra ? 1 : 0));
}

/** Adds up the items on a bill, then splits the total as `splitEvenly` does. */
export function splitBill(items, count) {
  return splitEvenly(addCents(...items), count);
}
