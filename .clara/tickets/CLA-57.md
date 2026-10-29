---
id: CLA-57
title: "The fake agent: every path a run can take, without spending"
type: story
status: in_progress
priority: p1
assignee: agent:claude
labels: [m5, conductor, tests]
epic: CLA-24
depends_on: [CLA-56]
rank: i0ch
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T14:13:47Z
started: 2026-11-18T14:13:47Z
---

E1's fake agent: a small script that takes Claude Code's flags, speaks its stream, and works the board through the MCP config it is handed, so the whole conductor is tested with nothing installed and nothing spent.

## Acceptance criteria

- [ ] It succeeds, fails the checks then fixes them, blocks with a question, asks for a permission, hangs, crashes, and goes over its budget, as told
- [ ] It calls Clara's tools through the MCP server named in the config it is given, as a real agent would
- [ ] It lives in test/fixtures and never ships
