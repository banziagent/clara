---
id: CLA-22
title: Load the plugin in a real Claude Code
type: task
status: in_progress
priority: p1
points: 2
assignee: agent:claude
labels: [m3, agents, plugin]
epic: CLA-14
depends_on: [CLA-20]
rank: i04p
created: 2026-11-17T18:06:21Z
updated: 2026-11-18T04:38:12Z
started: 2026-11-18T04:38:12Z
---

In a temporary project under the OS temp folder, never the user's own config: install the plugin, list the tools, call clara_project and clara_next. One run, capped, recorded in EVIDENCE.

## Acceptance criteria

- [ ] The run is recorded in docs/EVIDENCE/M3.md with its output
- [ ] Nothing outside the temporary folder changed
