---
id: CLA-40
title: Archiving an unfinished dependency blocks its dependents, but CLI.md says it counts as finished
type: bug
status: done
priority: p2
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i08p
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T22:29:16Z
started: 2026-11-17T22:28:40Z
completed: 2026-11-17T22:29:16Z
---

M2 review #6. library/ops/tickets.ts:605 vs docs/CLI.md:528.

## Acceptance criteria

- [x] Behaviour and docs agree, and the archive warning names the tickets left waiting

## Handoff

Kept the behaviour (an archived ticket counts as finished only if done), fixed the docs, and the archive warning names the live unfinished dependents in number order with the unlink to go on. D-062; ops and CLI tests; three mutations caught.
