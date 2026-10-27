---
id: CLA-50
title: "Live updates: the board changes on its own"
type: story
status: in_progress
priority: p1
assignee: agent:claude
labels: [m4, server, web]
epic: CLA-23
rank: i0ax
created: 2026-11-18T05:30:22Z
updated: 2026-11-18T12:02:36Z
started: 2026-11-18T12:02:36Z
---

A change from the CLI, an agent or a teammate reaches every open page without a reload. The server watches the storage and sends each page what changed since its version; a page that missed a step reloads the snapshot. Text being typed is never lost.

## Acceptance criteria

- [ ] A change made with the CLI appears on an open page within a second
- [ ] A page gets only the tickets that changed, and catches up from a snapshot when it falls behind
- [ ] A draft being typed survives an update to the ticket it is on
