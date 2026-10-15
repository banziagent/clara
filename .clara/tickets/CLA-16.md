---
id: CLA-16
title: MCP resources and prompts
type: story
status: done
priority: p1
points: 3
assignee: agent:claude
labels: [m3, mcp]
epic: CLA-14
depends_on: [CLA-15]
rank: i03d
created: 2026-11-17T18:06:20Z
updated: 2026-11-18T00:40:30Z
started: 2026-11-18T00:39:43Z
completed: 2026-11-18T00:40:30Z
---

Resources `clara://idea`, `clara://guide` and `clara://ticket/{id}`; prompts plan, standup, review and retro. The idea resource reads IDEA_PATH, which nothing uses yet.

## Acceptance criteria

- [x] Each resource and prompt is listed and readable
- [x] A ticket id that is not valid is refused, never read from outside .clara

## Handoff

Resources in mcp/resources.ts, prompts in mcp/prompts.ts, registered by createServer. test/integration/mcp.test.ts lists and reads each over stdio and HTTP, and refuses ids that reach outside .clara.
