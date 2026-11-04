import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCents, subtractCents } from '../src/arithmetic.js';
import { parseCents } from '../src/cents.js';

test('adds amounts that floating point gets wrong', () => {
  assert.notEqual(0.1 + 0.2, 0.3);
  assert.equal(addCents(parseCents('0.10'), parseCents('0.20')), parseCents('0.30'));
});

test('adds any number of amounts, and none to zero', () => {
  assert.equal(addCents(1250, 899, 1), 2150);
  assert.equal(addCents(), 0);
  assert.equal(subtractCents(2150, 2151), -1);
});

test('refuses a fraction of a cent', () => {
  assert.throws(() => addCents(100, 0.5), TypeError);
  assert.throws(() => subtractCents(100, Number.NaN), TypeError);
});

test('refuses a total too large to hold exactly', () => {
  assert.throws(() => addCents(Number.MAX_SAFE_INTEGER, 1), RangeError);
});
