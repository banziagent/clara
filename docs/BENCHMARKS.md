# Benchmarks

Measured by `npm run budgets` on the build machine. Timings are the best of 15 runs, because
load on the machine only ever makes a run slower. CI measures the same budgets on every push
and fails when one is broken.

Machine: Apple silicon, macOS 26.3, Node 22.17.1. Node itself starts in about 25 ms here.

| Budget | Limit | Measured | Milestone |
|---|---|---|---|
| `clara --version` cold start | 100 ms | 29 ms | M0 |
| Packed npm tarball | 3 MB | 0.01 MB | M0 |
| `clara list` on 1,000 tickets | 200 ms | not measured yet | M2 |
| Board data for 10,000 tickets, warm | 500 ms | not measured yet | M1 |
| Web first load, gzipped | 100 KB | not measured yet | M4 |
| Any lazy web chunk, gzipped | 60 KB | not measured yet | M4 |
