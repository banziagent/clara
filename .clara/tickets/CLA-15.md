---
id: CLA-15
title: Serve the operations as MCP tools over stdio
type: story
status: done
priority: p0
points: 8
assignee: agent:claude
labels: [m3, mcp]
epic: CLA-14
rank: i035
created: 2026-11-17T18:06:20Z
updated: 2026-11-18T00:34:22Z
started: 2026-11-18T00:33:34Z
completed: 2026-11-18T00:34:22Z
---

`clara mcp` speaks MCP over stdio. Tools come from the operation registry, twenty or fewer, each acting as `agent:<name>`, never as a person. Lists are one line per ticket; one ticket is full Markdown. A refusal comes back as a tool error carrying its hint. No tool deletes anything. Read-only tools carry annotations.

## Acceptance criteria

- [x] The D5 tools whose operations exist are served, sixteen of nineteen, and no others; the other three are CLA-47 and CLA-48
- [x] A person's identity cannot be claimed over MCP
- [x] Refusals are tool errors whose text includes the hint

## Handoff

clara mcp serves 16 tools over stdio (mcp/stdio.ts, mcp/server.ts, mcp/tools.ts). test/integration/mcp.test.ts drives it with the official client in-process: handshake, tool list and annotations, the full loop, refusals, actors, NO_BOARD then init, -C, fences and warnings, and HTTP. Resources and prompts are CLA-16.
