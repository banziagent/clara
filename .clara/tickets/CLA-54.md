---
id: CLA-54
title: The activity, idea and settings views
type: story
status: done
priority: p2
assignee: agent:claude
labels: [m4, web]
epic: CLA-23
rank: i0bt
created: 2026-11-18T05:30:22Z
updated: 2026-11-18T10:57:32Z
started: 2026-11-18T10:21:38Z
completed: 2026-11-18T10:57:32Z
---

Activity as one feed of what people and agents did, the idea with an editor, and settings for people, agents, checks, routing, review policy and copy-paste setup for each agent. The web UI can never grant trust (D8).

## Acceptance criteria

- [x] Activity lists every event with its actor, and filters by ticket and actor
- [x] The idea is edited and saved through idea.update
- [x] Settings edit the config through config.set and show each agent's setup command; nothing there grants trust

## Handoff

Activity, idea and settings views are built and committed: the feed by day with ticket and actor filters; the idea editor with live stale detection (D-093); settings saved field by field through config.set, list settings from the latest board, setup commands with copy, nothing that trusts a command (D-094). Routing and the conductor wait for M5, the scrubber and plan tree for M6 (STATUS). Axe clean at 390 and 1440 in both themes. Next: CLA-50's live-update proof and CLA-55's e2e journeys.
