---
id: CLA-46
title: "Windows: make hosted CI pass again"
type: bug
status: in_progress
priority: p0
assignee: agent:claude
labels: [ci, windows]
epic: CLA-1
rank: i0a1
created: 2026-11-17T23:22:49Z
updated: 2026-11-17T23:22:55Z
started: 2026-11-17T23:22:55Z
---

Hosted CI run 44197512471 at 6fab2cd failed 8 tests on windows-latest. A check that times out is never stopped on Windows, so clara verify waits for good. Trust is keyed by a path that a worktree spells differently (RUNNER~1 against runneradmin), so a worktree loses its trust. Three tests spell paths the POSIX way.

## Acceptance criteria

- [ ] A check that times out on Windows is stopped with everything it started, and the run returns
- [ ] Once a check has ended, the run stops waiting for output something it left running still holds, and says so
- [ ] A worktree finds the trust its main checkout was given, however the system spells the path
- [ ] Hosted CI passes on every job
