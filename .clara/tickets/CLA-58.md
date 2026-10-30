---
id: CLA-58
title: Worktrees and run records
type: story
status: in_progress
priority: p1
assignee: agent:claude
labels: [m5, conductor]
epic: CLA-24
rank: i0cp
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T14:32:40Z
started: 2026-11-18T14:32:40Z
---

Each run works in a git worktree of its own under CLARA_HOME, on its own branch, and leaves a record and a log Clara can read after a crash.

## Acceptance criteria

- [ ] A run gets a worktree under CLARA_HOME on clara/<id>-<slug> from the base branch, and the setup commands run in it only once a person trusted them
- [ ] A run's record and raw log live in .clara/.local, with common secret patterns masked before anything is stored or shown
- [ ] Runs a crash left behind are found and closed the next time Clara starts runs
- [ ] Integration tests with real git, on every platform CI runs
