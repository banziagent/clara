---
id: CLA-46
title: "Windows: make hosted CI pass again"
type: bug
status: done
priority: p0
assignee: agent:claude
labels: [ci, windows]
epic: CLA-1
rank: i0a1
created: 2026-11-17T23:22:49Z
updated: 2026-11-17T23:32:16Z
started: 2026-11-17T23:22:55Z
completed: 2026-11-17T23:32:16Z
---

Hosted CI run 44197512471 at 1c128f5 failed 8 tests on windows-latest. A check that times out is never stopped on Windows, so clara verify waits for good. Trust is keyed by a path that a worktree spells differently (RUNNER~1 against runneradmin), so a worktree loses its trust. Three tests spell paths the POSIX way.

## Acceptance criteria

- [x] A check that times out on Windows is stopped with everything it started, and the run returns
- [x] Once a check has ended, the run stops waiting for output something it left running still holds, and says so
- [x] A worktree finds the trust its main checkout was given, however the system spells the path
- [x] Hosted CI passes on every job

## Handoff

Windows CI fixed: taskkill /t /f stops a timed-out check's whole tree; a check that ends while something it started holds the output returns after drainMs and says so (LEFT_RUNNING, D-070); trust and the cache key a checkout by realpathSync.native so short and long Windows names agree; three tests spell paths and programs the Windows way. Hosted run 44199352044 at e8dc257 passed on all seven jobs.
