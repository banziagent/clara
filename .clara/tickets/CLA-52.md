---
id: CLA-52
title: The board view
type: story
status: in_progress
priority: p1
assignee: agent:claude
labels: [m4, web]
epic: CLA-23
rank: i0bd
created: 2026-11-18T05:30:22Z
updated: 2026-11-18T10:18:42Z
started: 2026-11-18T10:18:42Z
---

Columns by status with work-in-progress limits, swimlanes by epic, assignee or priority, a filter bar using the query language with autocomplete, and drag and drop by mouse, touch and keyboard. A card held by an agent carries its colour and its latest real activity; a card that moves travels to its column.

## Acceptance criteria

- [ ] Cards move by pointer and by keyboard, with optimistic updates that roll back on refusal
- [ ] Swimlanes, WIP limits and the query filter with autocomplete work
- [ ] Agent cards show their hue and latest activity, moves travel, and a throttled live region announces them
