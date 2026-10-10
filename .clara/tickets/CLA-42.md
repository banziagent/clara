---
id: CLA-42
title: Validation errors name the operation and field, not the flag
type: bug
status: done
priority: p2
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i095
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T22:39:44Z
started: 2026-11-17T22:39:13Z
completed: 2026-11-17T22:39:44Z
---

M2 review #8. engine.ts:100: ticket.create: due: must be a date. The CLI should say --due and point at the command's help. config key gives no next step.

## Acceptance criteria

- [x] CLI validation errors name --flags and the command's help, with tests

## Handoff

CLI validation errors name the typed flag or argument and the command's help; only typed fields of the command's own operation are renamed; details unchanged. D-064; unit and CLI tests; six mutations caught.
