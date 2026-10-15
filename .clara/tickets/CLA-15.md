---
id: CLA-15
title: Serve the operations as MCP tools over stdio
type: story
status: in_progress
priority: p0
points: 8
assignee: agent:claude
labels: [m3, mcp]
epic: CLA-14
rank: i035
created: 2026-11-17T18:06:20Z
updated: 2026-11-18T00:33:34Z
started: 2026-11-18T00:33:34Z
---

`clara mcp` speaks MCP over stdio. Tools come from the operation registry, twenty or fewer, each acting as `agent:<name>`, never as a person. Lists are one line per ticket; one ticket is full Markdown. A refusal comes back as a tool error carrying its hint. No tool deletes anything. Read-only tools carry annotations.

## Acceptance criteria

- [ ] The tools listed in D5 exist and no others
- [ ] A person's identity cannot be claimed over MCP
- [ ] Refusals are tool errors whose text includes the hint
