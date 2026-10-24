---
id: CLA-53
title: The ticket, backlog and sprint views
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m4, web]
epic: CLA-23
rank: i0bl
created: 2026-11-18T05:30:22Z
updated: 2026-11-18T10:20:50Z
started: 2026-11-18T09:34:10Z
completed: 2026-11-18T10:20:50Z
---

The ticket panel with every field editable in place, sanitised Markdown with live checkboxes, dependencies, commit and pull request, the handoff note, the timeline and a comment box. The backlog as a ranked, virtualised list grouped by sprint with drag to reorder, quick add and bulk edit. The sprint with goal, dates, commitment, burndown and burnup, start and close.

## Acceptance criteria

- [x] Every ticket field edits in place and Markdown is sanitised
- [x] The backlog reorders and moves between sprints by drag and keyboard, with quick add and bulk edit
- [x] The sprint view draws burndown and burnup in SVG and starts and closes sprints

## Handoff

The ticket panel, the backlog and the sprint view are built and checked in the browser at 1440, 1024 and 390 in both themes, with axe clean on each. The sprint view's charts are pure functions in web/views/sprint/chart.ts, tested alone; its words and counts are in facts.ts. Decisions D-091 and D-092 record the backlog and the sprint view. Left for CLA-55: these journeys as Playwright tests, and the screenshots kept in docs/screenshots.
