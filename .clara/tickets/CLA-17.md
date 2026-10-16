---
id: CLA-17
title: MCP conformance over stdio
type: task
status: in_progress
priority: p0
points: 3
assignee: agent:claude
labels: [m3, mcp, tests]
epic: CLA-14
depends_on: [CLA-15]
rank: i03l
created: 2026-11-17T18:06:20Z
updated: 2026-11-18T00:50:41Z
started: 2026-11-18T00:50:41Z
---

Start `clara mcp` as a child process and drive it with the official SDK client: initialise, list, call each tool, read each resource, get each prompt, and check every response against the protocol schema.

## Acceptance criteria

- [ ] The test runs in the e2e-free suite, with no network
- [ ] It fails when a tool's schema and its operation's schema disagree
