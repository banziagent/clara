/**
 * Amounts of money as integer cents. Floating point cannot hold 0.10 exactly, so a sum of
 * prices drifts; a whole number of cents never does.
 */

const AMOUNT = /^(-)?(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Reads an amount such as "12.50", "12.5", "12" or "-3.07" into cents. Anything else, such
 * as "12.505" or "1,000", is refused rather than rounded or guessed at.
 */
export function parseCents(text) {
  const match = AMOUNT.exec(String(text).trim());
  if (match === null) throw new RangeError(`Not an amount of money: ${JSON.stringify(text)}`);
  const [, minus, whole, fraction = ''] = match;
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) throw new RangeError(`Too large an amount: ${text}`);
  return minus === undefined || cents === 0 ? cents : -cents;
}
