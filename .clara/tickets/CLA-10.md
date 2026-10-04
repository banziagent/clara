---
id: CLA-10
title: verify.record counts an empty run as a pass
type: bug
status: done
priority: p1
points: 1
assignee: agent:claude
labels: [m2, gates]
epic: CLA-1
rank: i021
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T18:12:13Z
started: 2026-11-17T18:07:25Z
completed: 2026-11-17T18:12:13Z
---

`verify.record` with `results: []` records `passed: true`, since every result of nothing passed. With gates review, that approves a ticket no check ran on.

## Acceptance criteria

- [ ] verify.record refuses an empty results list with a hint
- [ ] A regression test proves gates review does not approve on an empty run
