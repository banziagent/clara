---
id: CLA-64
title: "Demo 1: clara demo"
type: story
status: todo
priority: p1
labels: [m5, demo]
epic: CLA-24
depends_on: [CLA-59, CLA-60]
rank: i0e1
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T12:16:24Z
---

A living board in ten seconds with nothing installed: scripted agents in a temporary repo, through the real dispatch code, clearly labelled a simulation.

## Acceptance criteria

- [ ] clara demo makes a temporary repo, starts the scripted agents through the real dispatch, and opens the board
- [ ] One agent asks a question, checks run, and tickets arrive in review, labelled a simulation throughout
- [ ] clara demo --headless runs in CI and in the packaged-install test
