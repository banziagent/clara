# ledger

Money in integer cents, so a bill always adds up.

Floating point cannot hold most prices exactly: in JavaScript, `0.1 + 0.2` is
`0.30000000000000004`. ledger keeps every amount as a whole number of cents, so sums, splits
and shares come out exact, and a bill split three ways still adds up to the bill.

## Use

```js
import { parseCents } from './src/cents.js';

parseCents('12.50'); // 1250
parseCents('-3.07'); // -307
parseCents('12.505'); // RangeError: it is refused, not rounded
```

## Splitting a bill

```js
import { splitEvenly } from './src/split.js';

splitEvenly(1000, 3); // [334, 333, 333]
```

When a bill does not divide evenly, the first people in the list pay one cent more each. The
same bill and the same list always split the same way, and the shares always add up to the
bill.

## Command line

```sh
$ npx ledger split 100.00 3
Person 1 pays $33.34
Person 2 pays $33.33
Person 3 pays $33.33
```

## Test

```sh
npm test
```
