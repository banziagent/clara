/**
 * Adding and taking away whole cents. Every input is checked to be a whole number of cents,
 * and every running total to be one JavaScript still holds exactly, so a sum is either right
 * or refused: never off by a fraction nobody sees.
 */

function whole(cents) {
  if (!Number.isSafeInteger(cents)) throw new TypeError(`Not a whole number of cents: ${cents}`);
  return cents;
}

/** The sum of any number of amounts in cents; 0 for none. */
export function addCents(...amounts) {
  let total = 0;
  for (const cents of amounts) {
    total += whole(cents);
    if (!Number.isSafeInteger(total)) {
      throw new RangeError('The total is too large to add up exactly.');
    }
  }
  return total;
}

/** `from` less `cents`. */
export function subtractCents(from, cents) {
  return addCents(from, -whole(cents));
}
