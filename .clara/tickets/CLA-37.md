---
id: CLA-37
title: Check output, secrets included, is written into the committed activity log
type: bug
status: todo
priority: p0
labels: [m2, review]
epic: CLA-1
rank: i081
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T19:37:51Z
---

M2 review #3. library/conductor/gates.ts:103 keeps the output tail for passing checks too, and workflow.ts:426 stores it unredacted in .clara/activity, so a check that prints env puts tokens in git. D15: secrets never enter the repo or logs.

## Acceptance criteria

- [ ] Check output kept in the log is masked for known token shapes and for values of env vars named like TOKEN, SECRET, KEY or PASSWORD, with a security test
