---
id: CLA-60
title: clara work, stop, runs and logs
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m5, conductor, cli]
epic: CLA-24
depends_on: [CLA-59]
rank: i0d5
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T16:51:55Z
started: 2026-11-18T16:48:36Z
completed: 2026-11-18T16:51:55Z
---

The loop that keeps agents busy, and the commands to watch and stop them.

## Acceptance criteria

- [x] clara work starts ready tickets up to max_parallel and starts what each one unblocks; --watch keeps going, --once stops when nothing is ready, --dry-run prints the waves
- [x] A run stops at its time limit, its turn and spend limits, and new runs pause at the daily spend ceiling
- [x] clara stop interrupts first, then ends the process; clara runs lists runs and clara logs <id> -f follows one
- [x] Three fake agents work through dependencies in waves, in a test

## Handoff

clara work (library/conductor/work.ts, cli/work.ts) starts ready tickets up to max_parallel and what each run unblocks, with --watch, --once, --max and --dry-run waves; the daily ceiling pauses new runs; clara stop interrupts then ends; clara runs and clara logs -f/--raw (cli/runs.ts). Three fake agents run in waves in test/integration/work.test.ts. D-104 records the design.
