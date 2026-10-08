---
id: CLA-36
title: doctor --fix loses a ticket when two branches create the same number in the same second
type: bug
status: done
priority: p0
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i07t
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T22:11:38Z
started: 2026-11-17T22:10:59Z
completed: 2026-11-17T22:11:38Z
---

M2 review #1. created is stored to the second, so two different tickets look like one edited on two sides (library/ops/doctor.ts:350), and the lost-duplicate pass matches the created event by ts (doctor.ts:455), rebuilding the wrong ticket. Repro: add on two branches within one second, merge, doctor --fix: one title is gone.

## Acceptance criteria

- [x] Two tickets created in the same second on two branches both survive doctor --fix, renumbered, with a regression test

## Handoff

Fixed in 34b4672. fixTickets treats two created events in the log as two tickets even when both sides share a created time; ours keeps the number on a tie; creationOf (library/doctor/checks.ts) matches a file to its creation by moment, then by recorded title, and gives up rather than guess. Tests in test/unit/ops/doctor.test.ts: the conflict case with a renamed side, the dropped-file case from both sides, and the case nothing can tell apart. Each rule was mutation-checked.
