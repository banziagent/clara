---
id: CLA-44
title: Number flags accept 0x10, 1e1 and padded numbers
type: bug
status: done
priority: p3
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i09l
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T22:49:44Z
started: 2026-11-17T22:46:57Z
completed: 2026-11-17T22:49:44Z
---

M2 review #10. cli/args.ts:106 uses Number(raw).

## Acceptance criteria

- [x] Number flags take plain decimal numbers only, with a property test

## Handoff

Number flags take plain digits (DECIMAL in cli/args.ts convert); other JS forms are refused with the plain value as a hint. D-066. Property test in args tests.
