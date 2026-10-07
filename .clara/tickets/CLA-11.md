---
id: CLA-11
title: Test project.migrate with real steps
type: chore
status: done
priority: p2
points: 2
assignee: agent:claude
labels: [m2, tests]
epic: CLA-1
rank: i029
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T19:03:06Z
started: 2026-11-17T18:56:00Z
completed: 2026-11-17T19:03:06Z
---

There is one format version, so `project.migrate` has only ever run with no steps. Register a test-only step and prove the operation applies it, records `migrated`, honours `--dry-run`, and stops on a newer board.

## Acceptance criteria

- [x] An operation-level test runs a real step end to end
- [x] A test checks that every hint naming a clara command names one that exists

## Handoff

project.migrate runs a real step end to end in test/unit/ops/migrate.test.ts (format 2 and one step swapped in for that file). test/unit/cli/hints.test.ts resolves every clara hint in library/ and cli/ against the command table and its flags; it found the NOT_FOUND hint naming list --all, now --archived.
