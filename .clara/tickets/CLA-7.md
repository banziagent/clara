---
id: CLA-7
title: A repaired conflict keeps its fix by accident
type: bug
status: in_progress
priority: p3
points: 1
assignee: agent:claude
labels: [m2, doctor]
epic: CLA-1
rank: i01d
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T18:52:17Z
started: 2026-11-17T18:52:17Z
---

In library/ops/doctor.ts the event data is built as `{ fix: 'replay', ...repairs.get(id) }`; a conflict repair is recorded as `conflict` only because the spread happens to overwrite `fix`. Make the kind of repair explicit.

## Acceptance criteria

- [ ] The fix kind is set in one place, not by spread order
- [ ] A test pins the event recorded for a conflict repair
