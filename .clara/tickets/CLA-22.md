---
id: CLA-22
title: Load the plugin in a real Claude Code
type: task
status: done
priority: p1
points: 2
assignee: agent:claude
labels: [m3, agents, plugin]
epic: CLA-14
depends_on: [CLA-20]
rank: i04p
created: 2026-11-17T18:06:21Z
updated: 2026-11-18T05:20:43Z
started: 2026-11-18T04:38:12Z
completed: 2026-11-18T05:20:43Z
---

In a temporary project under the OS temp folder, never the user's own config: install the plugin, list the tools, call clara_project and clara_next. One run, capped, recorded in EVIDENCE.

## Acceptance criteria

- [x] The run is recorded in docs/EVIDENCE/M3.md with its output
- [x] Nothing outside the temporary folder changed

## Handoff

Two runs in docs/EVIDENCE/M3.md: the first installed the plugin in an isolated Claude Code 2.1.327, listed its 16 tools and called clara_project and clara_next over the command it starts; after the review moved the plugin to npx --prefix, the second connected it again from a project that plants its own clara, which never ran, and the hook printed the held ticket. Both used CLAUDE_CONFIG_DIR and an npm cache under the OS temp folder; no model was called.
