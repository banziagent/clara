---
id: CLA-5
title: Replay never compares points
type: bug
status: todo
priority: p2
points: 2
labels: [m2, format]
epic: CLA-1
rank: i00x
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T18:06:19Z
---

`compareWithReplay` (library/log/replay.ts) checks status, assignee and sprint against the files, but never points, though replay rebuilds them. A ticket whose estimate was changed by hand without an event passes `clara doctor`, and burndown is computed from the wrong number.

## Acceptance criteria

- [ ] compareWithReplay reports a points mismatch
- [ ] clara doctor --fix records the correction as an event
- [ ] A regression test changes points by hand and expects doctor to say so
