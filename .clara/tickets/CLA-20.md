---
id: CLA-20
title: The Claude Code plugin
type: story
status: in_progress
priority: p1
points: 5
assignee: agent:claude
labels: [m3, agents, plugin]
epic: CLA-14
depends_on: [CLA-15, CLA-19]
rank: i049
created: 2026-11-17T18:06:20Z
updated: 2026-11-18T01:19:46Z
started: 2026-11-18T01:19:46Z
---

plugin/ holds the main skill and its reference files, the user-invoked skills (plan, next, standup, review), an MCP config running `npx -y clara mcp`, and a session-start hook written against the current hooks docs. A marketplace file sits at the repo root.

## Acceptance criteria

- [ ] The plugin passes the plugin validator
- [ ] The skills name only tools that exist
