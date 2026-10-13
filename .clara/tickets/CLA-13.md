---
id: CLA-13
title: Set the Windows limit for clara list from a hosted run
type: task
status: in_progress
priority: p2
points: 1
assignee: agent:claude
labels: [m2, ci, perf]
epic: CLA-1
rank: i02p
created: 2026-11-17T18:06:20Z
updated: 2026-11-17T23:35:22Z
started: 2026-11-17T23:35:22Z
---

D-037 reports `clara list` on Windows instead of enforcing it, because no Windows machine had measured it. Run the hosted CI, read the number, and set a limit with headroom.

## Acceptance criteria

- [ ] The budget is enforced on Windows with a limit taken from a measured run
- [ ] BENCHMARKS and DECISIONS say where the number came from
