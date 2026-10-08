---
id: CLA-36
title: doctor --fix loses a ticket when two branches create the same number in the same second
type: bug
status: todo
priority: p0
labels: [m2, review]
epic: CLA-1
rank: i07t
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T19:37:51Z
---

M2 review #1. created is stored to the second, so two different tickets look like one edited on two sides (library/ops/doctor.ts:350), and the lost-duplicate pass matches the created event by ts (doctor.ts:455), rebuilding the wrong ticket. Repro: add on two branches within one second, merge, doctor --fix: one title is gone.

## Acceptance criteria

- [ ] Two tickets created in the same second on two branches both survive doctor --fix, renumbered, with a regression test
