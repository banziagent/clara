import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.js';

test('splits a bill, and says who pays the extra cent', () => {
  assert.deepEqual(run(['split', '100.00', '3']), {
    code: 0,
    out: ['Person 1 pays $33.34', 'Person 2 pays $33.33', 'Person 3 pays $33.33'],
    err: [],
  });
});

test('explains itself when it is used wrongly', () => {
  assert.equal(run([]).code, 2);
  assert.match(run(['split', '100']).err[0], /^Usage: ledger split/);
  assert.deepEqual(run(['split', '100', '0']).err, ['Split among one person or more, not "0".']);
  assert.deepEqual(run(['split', '12.505', '2']).err, ['Not an amount of money: "12.505"']);
  assert.deepEqual(run(['split', '-5', '2']).err, ['Not a bill to split: -5']);
});

test('runs as a command', () => {
  const bin = fileURLToPath(new URL('../bin/ledger.js', import.meta.url));
  const out = execFileSync(process.execPath, [bin, 'split', '10', '4'], { encoding: 'utf8' });
  assert.equal(out, 'Person 1 pays $2.50\nPerson 2 pays $2.50\nPerson 3 pays $2.50\nPerson 4 pays $2.50\n');
});
