---
id: CLA-50
title: "Live updates: the board changes on its own"
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m4, server, web]
epic: CLA-23
rank: i0ax
created: 2026-11-18T05:30:22Z
updated: 2026-11-18T12:05:32Z
started: 2026-11-18T12:02:36Z
completed: 2026-11-18T12:05:32Z
---

A change from the CLI, an agent or a teammate reaches every open page without a reload. The server watches the storage and sends each page what changed since its version; a page that missed a step reloads the snapshot. Text being typed is never lost.

## Acceptance criteria

- [x] A change made with the CLI appears on an open page within a second
- [x] A page gets only the tickets that changed, and catches up from a snapshot when it falls behind
- [x] A draft being typed survives an update to the ticket it is on

## Handoff

Built across M4: server/live.ts sends the whole board, then each change; the store asks for a whole board when it missed a step; the panel keeps a draft through an update. Proven by test/integration/server.test.ts (whole board, then each change as it lands), test/unit/web/store.test.ts (takes the board whole, then patches, and asks for a whole board when one was missed), and the journeys in test/e2e/board.spec.ts (a terminal change reaches the page within a second; words being typed survive a change from elsewhere).
