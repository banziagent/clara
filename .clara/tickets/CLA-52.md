---
id: CLA-52
title: The board view
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m4, web]
epic: CLA-23
rank: i0bd
created: 2026-11-18T05:30:22Z
updated: 2026-11-18T10:21:25Z
started: 2026-11-18T10:18:42Z
completed: 2026-11-18T10:21:25Z
---

Columns by status with work-in-progress limits, swimlanes by epic, assignee or priority, a filter bar using the query language with autocomplete, and drag and drop by mouse, touch and keyboard. A card held by an agent carries its colour and its latest real activity; a card that moves travels to its column.

## Acceptance criteria

- [x] Cards move by pointer and by keyboard, with optimistic updates that roll back on refusal
- [x] Swimlanes, WIP limits and the query filter with autocomplete work
- [x] Agent cards show their hue and latest activity, moves travel, and a throttled live region announces them

## Handoff

The board was built in 4a109fa, 51107b5 and 86fa3a5: columns with WIP limits read from config, lanes by epic, assignee or priority, the header filter suggesting fields then values, drag by pointer and touch, carry by keyboard (Space, arrows, Space), optimistic moves that roll back on refusal, cards that travel with FLIP unless motion is reduced, an agent's hue and live line on its cards, and one assertive live region the store throttles to one announcement every two seconds. Left for CLA-55: these as Playwright journeys with axe.
