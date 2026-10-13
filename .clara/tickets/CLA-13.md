---
id: CLA-13
title: Set the Windows limit for clara list from a hosted run
type: task
status: done
priority: p2
points: 1
assignee: agent:claude
labels: [m2, ci, perf]
epic: CLA-1
rank: i02p
created: 2026-11-17T18:06:20Z
updated: 2026-11-17T23:36:06Z
started: 2026-11-17T23:35:22Z
completed: 2026-11-17T23:36:06Z
---

D-037 reports `clara list` on Windows instead of enforcing it, because no Windows machine had measured it. Run the hosted CI, read the number, and set a limit with headroom.

## Acceptance criteria

- [x] The budget is enforced on Windows with a limit taken from a measured run
- [x] BENCHMARKS and DECISIONS say where the number came from

## Handoff

Windows limit for clara list on 1,000 tickets is 400 ms, enforced, from hosted run 44199352044 (303.8 ms best of 15). D-071 replaces D-037; BENCHMARKS has the three systems' hosted numbers. Budget output now prints git config's start-up next to Node's.
