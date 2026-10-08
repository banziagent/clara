---
id: CLA-38
title: Global flags are taken out of unquoted free text
type: bug
status: in_progress
priority: p1
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i089
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T22:17:16Z
started: 2026-11-17T22:17:16Z
---

M2 review #2. cli/run.ts splitGlobals strips --json, -q, --as, -C and -h anywhere before --, so clara comment 1 Run it with -q drops words, --as inside text changes the actor, and -C inside text writes to another board.

## Acceptance criteria

- [ ] A global flag inside a rest positional's words is refused with a hint to quote the text, with a regression test
