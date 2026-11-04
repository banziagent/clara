import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCents } from '../src/arithmetic.js';
import { splitBill, splitEvenly } from '../src/split.js';

test('splits evenly when it can', () => {
  assert.deepEqual(splitEvenly(900, 3), [300, 300, 300]);
});

test('gives the extra cents to the first people, one each', () => {
  assert.deepEqual(splitEvenly(1000, 3), [334, 333, 333]);
  assert.deepEqual(splitEvenly(1001, 3), [334, 334, 333]);
  assert.deepEqual(splitEvenly(2, 3), [1, 1, 0]);
});

test('always adds up to the bill', () => {
  for (const total of [0, 1, 99, 1000, 12345, 999999]) {
    for (let count = 1; count <= 7; count += 1) {
      assert.equal(addCents(...splitEvenly(total, count)), total, `${total} among ${count}`);
    }
  }
});

test('splits the total of a bill with several items', () => {
  assert.deepEqual(splitBill([1250, 899, 1], 2), [1075, 1075]);
});

test('refuses to split among nobody, or a bill below zero', () => {
  assert.throws(() => splitEvenly(1000, 0), RangeError);
  assert.throws(() => splitEvenly(1000, 1.5), RangeError);
  assert.throws(() => splitEvenly(-1, 2), RangeError);
});
