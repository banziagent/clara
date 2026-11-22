---
id: CLA-37
title: Check output, secrets included, is written into the committed activity log
type: bug
status: done
priority: p0
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i081
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T22:06:21Z
started: 2026-11-17T22:05:39Z
completed: 2026-11-17T22:06:21Z
---

M2 review #3. library/conductor/gates.ts:103 keeps the output tail for passing checks too, and workflow.ts:426 stores it unredacted in .clara/activity, so a check that prints env puts tokens in git. D15: secrets never enter the repo or logs.

## Acceptance criteria

- [x] Check output kept in the log is masked for known token shapes and for values of env vars named like TOKEN, SECRET, KEY or PASSWORD, with a security test

## Handoff

Fixed in 5b31bf7 and documented in 94b007c (D-059). library/conductor/redact.ts hides secret-named env values and known token shapes; gates.ts hides them before cutting the tail; verify.record keeps no tail for a passing check and hides shapes again. Tests: test/unit/conductor/redact.test.ts, test/unit/ops/workflow.test.ts, test/security/secrets.test.ts. Each layer was mutation-checked.
