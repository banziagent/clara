---
id: CLA-58
title: Worktrees and run records
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m5, conductor]
epic: CLA-24
rank: i0cp
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T14:44:45Z
started: 2026-11-18T14:32:40Z
completed: 2026-11-18T14:44:45Z
---

Each run works in a git worktree of its own under CLARA_HOME, on its own branch, and leaves a record and a log Clara can read after a crash.

## Acceptance criteria

- [x] A run gets a worktree under CLARA_HOME on clara/<id>-<slug> from the base branch, and the setup commands run in it only once a person trusted them
- [x] A run's record and raw log live in .clara/.local, with common secret patterns masked before anything is stored or shown
- [x] Runs a crash left behind are found and closed the next time Clara starts runs
- [x] Integration tests with real git, on every platform CI runs

## Handoff

Worktrees: library/git/worktree.ts (git, local commands only) and library/conductor/worktree.ts (openWorktree/closeWorktree: CLARA_HOME/worktrees/<repo>-<digest>/<id> on clara/<id>-<slug>, setup once and only when trusted, failed setup cleaned up). Runs: library/conductor/runs.ts (runStore with masked events and line-masked raw log capped at 20 MB; reconcileRuns closes orphaned runs as crashed). D-102. Not yet: run_started/run_finished board ops and calling reconcile at dispatch start (CLA-59).
