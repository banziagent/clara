---
id: CLA-32
title: A query that starts with a minus is read as a flag
type: bug
status: done
priority: p2
assignee: agent:claude
labels: [m2, cli]
epic: CLA-1
rank: i06x
created: 2026-11-17T18:37:21Z
updated: 2026-11-17T18:42:28Z
started: 2026-11-17T18:37:21Z
completed: 2026-11-17T18:42:28Z
---

Found using Clara on its own board: `clara list -status:done label:m2` stops with "Unknown flag -s", so the way QUERY.md says to leave tickets out cannot start a query on the command line. Only `clara list -- -status:done` works, and nothing says so. The same goes for `clara board` and `clara view save`.

## Acceptance criteria

- [x] A word shaped like a left-out term, such as -status:done, -label:auth or -(type:bug or type:chore), is part of the query for list, board and view save
- [x] Any other word that starts with a minus is still a flag, and an unknown one says how to put a minus word in a query

## Handoff

tokenize takes an option query; list, board and view save pass it. LEFT_OUT_TERM follows the lexer's field names; declared shorts win. Unit tests, a property test and a lifecycle check; both mutations caught.
