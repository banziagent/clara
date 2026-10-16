---
id: CLA-19
title: One working agreement, sent everywhere
type: story
status: done
priority: p0
points: 2
assignee: agent:claude
labels: [m3, agents]
epic: CLA-14
rank: i041
created: 2026-11-17T18:06:20Z
updated: 2026-11-18T01:19:45Z
started: 2026-11-17T23:50:41Z
completed: 2026-11-18T01:19:45Z
---

Ten rules for an agent working a Clara board, written once, and sent by the skill, the MCP instructions, the dispatch prompt and the AGENTS.md block. A test proves every copy is the one source.

## Acceptance criteria

- [x] The agreement has ten rules and lives in one file
- [x] A test fails if any channel carries a different copy

## Handoff

The agreement is one file, library/context/agreement.ts. mcp/channels.ts builds the main skill and the AGENTS.md block from it; test/unit/mcp/channels.test.ts holds the MCP instructions, the guide, the skill as generated and as committed, and the block to the one text, and fails on a one-word change. The dispatch prompt joins the table in M5.
