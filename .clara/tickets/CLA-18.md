---
id: CLA-18
title: Generate docs/MCP.md
type: chore
status: todo
priority: p2
points: 1
labels: [m3, docs]
epic: CLA-14
depends_on: [CLA-15]
rank: i03t
created: 2026-11-17T18:06:20Z
updated: 2026-11-17T18:06:20Z
---

The tool reference is generated from the registry, like docs/CLI.md, and the docs gate fails when it is stale.

## Acceptance criteria

- [ ] docs/MCP.md lists every tool, resource and prompt with its input
- [ ] npm run docs -- --check fails on a stale copy
