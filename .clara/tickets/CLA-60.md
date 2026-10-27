---
id: CLA-60
title: clara work, stop, runs and logs
type: story
status: todo
priority: p1
labels: [m5, conductor, cli]
epic: CLA-24
depends_on: [CLA-59]
rank: i0d5
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T12:16:24Z
---

The loop that keeps agents busy, and the commands to watch and stop them.

## Acceptance criteria

- [ ] clara work starts ready tickets up to max_parallel and starts what each one unblocks; --watch keeps going, --once stops when nothing is ready, --dry-run prints the waves
- [ ] A run stops at its time limit, its turn and spend limits, and new runs pause at the daily spend ceiling
- [ ] clara stop interrupts first, then ends the process; clara runs lists runs and clara logs <id> -f follows one
- [ ] Three fake agents work through dependencies in waves, in a test
