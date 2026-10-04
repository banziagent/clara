---
id: CLA-11
title: Test project.migrate with real steps
type: chore
status: todo
priority: p2
points: 2
labels: [m2, tests]
epic: CLA-1
rank: i029
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T18:06:19Z
---

There is one format version, so `project.migrate` has only ever run with no steps. Register a test-only step and prove the operation applies it, records `migrated`, honours `--dry-run`, and stops on a newer board.

## Acceptance criteria

- [ ] An operation-level test runs a real step end to end
- [ ] A test checks that every hint naming a clara command names one that exists
