---
id: CLA-43
title: clara log keeps a renumbered ticket's history on its old id
type: bug
status: done
priority: p2
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i09d
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T22:45:47Z
started: 2026-11-17T22:44:30Z
completed: 2026-11-17T22:45:47Z
---

M2 review #9. After doctor renumbers a ticket, log 2 shows both creations and log 3 only renumbered.

## Acceptance criteria

- [x] log follows renumbered events, with a regression test

## Handoff

clara log files a renumbered ticket's creation under its new number (movedCreations in library/log/log.ts, used by activity.list); prints 'renumbered from X'. D-065. Tests in log, doctor and print tests.
