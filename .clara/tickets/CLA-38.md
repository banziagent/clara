---
id: CLA-38
title: Global flags are taken out of unquoted free text
type: bug
status: done
priority: p1
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i089
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T22:17:50Z
started: 2026-11-17T22:17:16Z
completed: 2026-11-17T22:17:50Z
---

M2 review #2. cli/run.ts splitGlobals strips --json, -q, --as, -C and -h anywhere before --, so clara comment 1 Run it with -q drops words, --as inside text changes the actor, and -C inside text writes to another board.

## Acceptance criteria

- [x] A global flag inside a rest positional's words is refused with a hint to quote the text, with a regression test

## Handoff

A flag with words of a text on both sides is refused (exit 2) in tokenize, global ones by the places splitGlobals keeps; queries exempt. Unit tests in args.test.ts, a lifecycle test that nothing is recorded on either board, D-060.
