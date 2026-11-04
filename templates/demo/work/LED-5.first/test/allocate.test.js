import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allocate } from '../src/allocate.js';
import { addCents } from '../src/arithmetic.js';

test('divides in proportion', () => {
  assert.deepEqual(allocate(1000, [70, 30]), [700, 300]);
  assert.deepEqual(allocate(500, [0, 1]), [0, 500]);
});

test('gives the cents left over to the largest remainders', () => {
  assert.deepEqual(allocate(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(allocate(1000, [1, 2]), [333, 667]);
});

test('always sums to the total', () => {
  const ratios = [[1, 1, 1], [1, 2], [3, 3, 4], [50, 30, 20], [1, 1, 1, 1, 1, 1, 1]];
  for (const total of [0, 1, 99, 100, 1001, 99999]) {
    for (const each of ratios) {
      assert.equal(addCents(...allocate(total, each)), total, `${total} by ${each}`);
    }
  }
});

test('refuses ratios it cannot divide by', () => {
  assert.throws(() => allocate(100, []), RangeError);
  assert.throws(() => allocate(100, [0, 0]), RangeError);
  assert.throws(() => allocate(100, [1, -1]), RangeError);
  assert.throws(() => allocate(100, [0.5, 0.5]), RangeError);
});
