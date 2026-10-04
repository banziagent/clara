---
id: CLA-17
title: MCP conformance over stdio
type: task
status: todo
priority: p0
points: 3
labels: [m3, mcp, tests]
epic: CLA-14
depends_on: [CLA-15]
rank: i03l
created: 2026-11-17T18:06:20Z
updated: 2026-11-17T18:06:20Z
---

Start `clara mcp` as a child process and drive it with the official SDK client: initialise, list, call each tool, read each resource, get each prompt, and check every response against the protocol schema.

## Acceptance criteria

- [ ] The test runs in the e2e-free suite, with no network
- [ ] It fails when a tool's schema and its operation's schema disagree
