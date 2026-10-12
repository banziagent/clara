---
id: CLA-45
title: Lists hide a ticket they cannot read, without a word
type: bug
status: in_progress
priority: p2
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i09t
created: 2026-11-17T23:10:45Z
updated: 2026-11-17T23:10:45Z
started: 2026-11-17T23:10:45Z
---

M2 review #5 follow-up. `list`, `board`, `search`, `next` and the other lists drop a ticket whose file cannot be read and say nothing, and `clara open` refuses it, though editing the file is how it gets fixed.

## Acceptance criteria

- [ ] Every operation that lists or counts tickets warns once when ticket files cannot be read, and --quiet drops it
- [ ] clara open opens an unreadable ticket's file, or prints its path, saying why it cannot be read
- [ ] A lifecycle test covers each command, mutation-checked, and D-069 records it
