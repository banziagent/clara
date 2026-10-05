---
id: CLA-7
title: A repaired conflict keeps its fix by accident
type: bug
status: done
priority: p3
points: 1
assignee: agent:claude
labels: [m2, doctor]
epic: CLA-1
rank: i01d
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T18:53:48Z
started: 2026-11-17T18:52:17Z
completed: 2026-11-17T18:53:48Z
---

In library/ops/doctor.ts the event data is built as `{ fix: 'replay', ...repairs.get(id) }`; a conflict repair is recorded as `conflict` only because the spread happens to overwrite `fix`. Make the kind of repair explicit.

## Acceptance criteria

- [x] The fix kind is set in one place, not by spread order
- [x] A test pins the event recorded for a conflict repair

## Handoff

Repairs map holds a typed ConflictRepair {kept, dropped}; the repaired event's fix is chosen in one place (conflict when there is one, else replay). doctor.test pins the full event for a merged conflict and the kind/side for renumbered ones; mutating it back fails 2 tests.
