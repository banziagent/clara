---
id: CLA-39
title: clara config writes a mistyped setting name
type: bug
status: done
priority: p1
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i08h
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T22:24:57Z
started: 2026-11-17T22:24:21Z
completed: 2026-11-17T22:24:57Z
---

M2 review #4. cli/custom.ts:401 has no near-miss on set; loose config sections accept revew.mode and stale_after_minute, which then do nothing, and doctor says healthy.

## Acceptance criteria

- [x] Setting an unknown key is refused with Did you mean, and doctor warns about unknown keys, with tests

## Handoff

config.set refuses unknown names and JSON values with unknown keys, suggesting the nearest real setting (names read from the zod schema); --unset removes any key; doctor warns per unknown key (unknown_setting). Tests in format/config, ops/project, doctor/checks and the CLI lifecycle; D-061.
