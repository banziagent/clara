import { parseCents } from './cents.js';
import { formatCents } from './format.js';
import { splitEvenly } from './split.js';

const USAGE = [
  'Usage: ledger split <amount> <people>',
  '',
  'Splits a bill evenly. When it does not divide, the first people pay a cent more each.',
];

/**
 * Runs `ledger` with its arguments, and gives back the exit code and the lines to print, so
 * the command can be tested without starting a process.
 */
export function run(args) {
  const [command, amount, people, ...rest] = args;
  if (command !== 'split' || amount === undefined || people === undefined || rest.length > 0) {
    return { code: 2, out: [], err: USAGE };
  }
  if (!/^\d+$/.test(people) || Number(people) < 1) {
    return { code: 2, out: [], err: [`Split among one person or more, not "${people}".`] };
  }
  let total;
  try {
    total = parseCents(amount);
  } catch (error) {
    return { code: 2, out: [], err: [error.message] };
  }
  if (total < 0) return { code: 2, out: [], err: [`Not a bill to split: ${amount}`] };
  const shares = splitEvenly(total, Number(people));
  return {
    code: 0,
    out: shares.map((cents, index) => `Person ${index + 1} pays ${formatCents(cents)}`),
    err: [],
  };
}
