import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCents } from '../src/format.js';

test('shows dollars and cents, with thousands grouped', () => {
  assert.equal(formatCents(123450), '$1,234.50');
  assert.equal(formatCents(100000000), '$1,000,000.00');
  assert.equal(formatCents(7), '$0.07');
  assert.equal(formatCents(0), '$0.00');
});

test('puts the minus sign before the symbol', () => {
  assert.equal(formatCents(-307), '-$3.07');
});

test('takes another symbol', () => {
  assert.equal(formatCents(250, { symbol: '€' }), '€2.50');
});

test('refuses a fraction of a cent', () => {
  assert.throws(() => formatCents(1.5), TypeError);
});
