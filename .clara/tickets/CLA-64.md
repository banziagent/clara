---
id: CLA-64
title: "Demo 1: clara demo"
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m5, demo]
epic: CLA-24
depends_on: [CLA-59, CLA-60]
rank: i0e1
created: 2026-11-18T12:16:24Z
updated: 2026-11-20T02:41:30Z
started: 2026-11-19T06:19:06Z
completed: 2026-11-20T02:41:30Z
---

A living board in ten seconds with nothing installed: scripted agents in a temporary repo, through the real dispatch code, clearly labelled a simulation.

## Acceptance criteria

- [x] clara demo makes a temporary repo, starts the scripted agents through the real dispatch, and opens the board
- [x] One agent asks a question, checks run, and tickets arrive in review, labelled a simulation throughout
- [x] clara demo --headless runs in CI and in the packaged-install test

## Handoff

Done (D-111): clara demo runs three scripted agents on a made-up project with the real work loop, worktrees, MCP server and merge, in a temporary folder with its own CLARA_HOME, labelled a simulation on every screen; one asks a question, one fails its checks and tries again, the lead answers, approves and merges. --headless runs in the package gate's packaged-install check (scripts/pack-smoke-extra.mjs), so in npm run ci and hosted CI.
