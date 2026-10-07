---
id: CLA-3
title: Say what M2 leaves unbuilt
type: chore
status: done
priority: p1
points: 1
assignee: agent:claude
labels: [m2, docs]
epic: CLA-1
rank: i00h
created: 2026-11-17T18:06:18Z
updated: 2026-11-17T19:13:17Z
started: 2026-11-17T19:09:24Z
completed: 2026-11-17T19:13:17Z
---

docs/STATUS.md lists what exists. It also has to list, plainly, what a reader might expect and will not find yet: the web board, the conductor, the MCP server, hosted mode, workspaces.

## Acceptance criteria

- [x] STATUS has a "Not built" section naming each later milestone's features
- [x] Nothing in README or CLI help claims a feature on that list

## Handoff

STATUS is at M2: the CLI rows with their tests, and a Not built table naming each later milestone's commands and features, plus the settings nothing reads yet. README and help claim none of them; the hints test now reads the README too, so a later README can only name commands that exist.
