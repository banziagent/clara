---
id: CLA-56
title: "Agent adapters: the interface, and Claude Code first"
type: story
status: in_progress
priority: p1
assignee: agent:claude
labels: [m5, conductor]
epic: CLA-24
rank: i0c9
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T12:48:22Z
started: 2026-11-18T12:48:22Z
---

The AgentAdapter of D8 and the events every agent's output becomes. Claude Code's command is built from the flags in B7 and checked against its own --help, and its stream is read into those events.

## Acceptance criteria

- [ ] The adapter interface and the normalised events of D8 exist, with a JSON Schema for the run record
- [ ] Claude Code's command carries stream-json with --verbose, an explicit permission mode, allowed and disallowed tools, a temporary MCP config, the working agreement, a session id Clara chooses, and turn and spend limits
- [ ] Its parser is tested on recorded streams, including one that breaks off and lines it does not know
