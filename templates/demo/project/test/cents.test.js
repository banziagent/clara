import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCents } from '../src/cents.js';

test('reads whole and fractional amounts into cents', () => {
  assert.equal(parseCents('12.50'), 1250);
  assert.equal(parseCents('12.5'), 1250);
  assert.equal(parseCents('12'), 1200);
  assert.equal(parseCents('0.07'), 7);
  assert.equal(parseCents(' 3.07 '), 307);
});

test('reads negative amounts, and zero without a sign', () => {
  assert.equal(parseCents('-3.07'), -307);
  assert.ok(Object.is(parseCents('-0'), 0));
});

test('refuses what it would have to round or guess', () => {
  for (const text of ['12.505', '1,000', '$5', '', '.5', 'twelve']) {
    assert.throws(() => parseCents(text), RangeError, text);
  }
});
