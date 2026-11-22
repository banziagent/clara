---
id: CLA-68
title: "Merge means done: clara sync"
type: story
status: done
priority: p1
labels: [m7, github]
epic: CLA-26
depends_on: [CLA-67]
rank: i0ex
created: 2026-11-20T01:28:58Z
updated: 2026-11-25T09:22:53Z
completed: 2026-11-25T09:22:53Z
---

D12's merge rule and the sync command: a closing keyword in what lands on the base branch marks the ticket done, credited to whoever merged.

## Acceptance criteria

- [ ] closes, fixes or resolves an id in a commit that lands on the base branch, or in the pull request title GitHub writes into a merge commit, marks it done, credited to the person who merged
- [ ] clara sync pulls fast-forward only, applies the rules, commits only .clara with a generated message, and pushes only when asked
- [ ] A second sync changes nothing, and --dry-run says what would change and changes nothing
