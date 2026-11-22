---
id: CLA-72
title: The GitHub Action and clara github setup
type: story
status: done
priority: p1
labels: [m7, github]
epic: CLA-26
depends_on: [CLA-68, CLA-71]
rank: i0ft
created: 2026-11-20T01:28:59Z
updated: 2026-11-25T09:22:55Z
completed: 2026-11-25T09:22:55Z
---

D12's Action with five modes, and the workflow templates that install it, guarded against commit loops and concurrent runs.

## Acceptance criteria

- [ ] clara action validate, sync, work, publish and digest are each tested against a fake GitHub
- [ ] clara github setup writes the chosen templates, each pinned to commit hashes and an exact version with least-privilege permissions, a timeout and a concurrency group
- [ ] A sync commit cannot start another sync, and a push that loses a race reads again and retries
