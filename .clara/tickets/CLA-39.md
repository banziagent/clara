---
id: CLA-39
title: clara config writes a mistyped setting name
type: bug
status: todo
priority: p1
labels: [m2, review]
epic: CLA-1
rank: i08h
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T19:37:51Z
---

M2 review #4. cli/custom.ts:401 has no near-miss on set; loose config sections accept revew.mode and stale_after_minute, which then do nothing, and doctor says healthy.

## Acceptance criteria

- [ ] Setting an unknown key is refused with Did you mean, and doctor warns about unknown keys, with tests
