---
id: CLA-34
title: A mistyped id gets no suggestion from show, restore or a link
type: bug
status: done
priority: p2
assignee: agent:claude
labels: [m2, cli]
epic: CLA-1
rank: i07d
created: 2026-11-17T19:17:22Z
updated: 2026-11-17T19:21:11Z
started: 2026-11-17T19:17:22Z
completed: 2026-11-17T19:21:11Z
---

D4 asks that a near-miss on an id suggests the right one. `tx.ticket` does, but `show`, `restore`, `link` and the fields that name another ticket (`--parent`, `--depends-on`) look ids up through `existing`, which accepts archived tickets and ends with a fixed hint: `clara show WEB-11` on a board with WEB-1 only says to run `clara list --archived`. An id written with another board's key, such as GEN-1 on the WEB board, gets nothing either.

## Acceptance criteria

- [x] A missing id at every lookup suggests the nearest live or archived id when there is one.
- [x] An id with the wrong key suggests the same number with the board's key when that ticket exists.
- [x] Tests cover show, restore and a dependency.

## Handoff

show, restore, link, --parent and --depends-on look ids up through Transaction.anyTicket, which suggests the nearest live or archived id. An id with another board's key names the same number on this board in the INVALID_ID hint. Tests cover get, restore, link and create.
