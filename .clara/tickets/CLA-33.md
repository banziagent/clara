---
id: CLA-33
title: clara init in a worktree writes the board into the main checkout
type: bug
status: done
priority: p1
assignee: agent:claude
labels: [m2, cli]
epic: CLA-1
rank: i075
created: 2026-11-17T19:13:47Z
updated: 2026-11-17T19:21:11Z
started: 2026-11-17T19:13:47Z
completed: 2026-11-17T19:21:11Z
---

Found by the fact-check of DECISIONS for CLA-2. D-055 says `clara init` in a linked worktree with no board tells you to run it in the main checkout. It does not: `init` never looks at `place.worktree`, opens the session with `creating: true`, which skips the NO_BOARD guard, and writes `.clara` into the main checkout, on whatever branch that checkout has, while saying "Created a board ... in .clara/" as if it were here.

## Acceptance criteria

- [x] clara init in a worktree with no board refuses, names the main checkout, and writes nothing in either checkout.
- [x] A regression test runs it in a real git worktree.

## Handoff

init refuses in a worktree with NO_BOARD and the main checkout's path, writing nothing anywhere; bare clara there says the same rather than offering a set-up. Regression test in cli-lifecycle runs it in a real git worktree, then sets up the main checkout and uses it from the worktree.
