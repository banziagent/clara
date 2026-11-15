---
id: CLA-62
title: "The other agents: Codex, Gemini or Antigravity, Cursor, OpenCode, Copilot CLI and custom"
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m5, conductor]
epic: CLA-24
depends_on: [CLA-56]
rank: i0dl
created: 2026-11-18T12:16:24Z
updated: 2026-11-20T02:30:25Z
started: 2026-11-19T06:19:05Z
completed: 2026-11-20T02:30:25Z
---

An adapter for each agent D8 names, written from each one's documentation, and custom for any command a person trusts.

## Acceptance criteria

- [x] Each adapter builds its command and reads its output into the normalised events, tested on streams written from its documentation
- [x] Every adapter not run against the real CLI says so: experimental, not tested against the real CLI
- [x] custom runs a command template from the config only once a person trusted it

## Handoff

Done (D-108, D-112, D-114): adapters for Codex, Gemini CLI, Antigravity CLI, Cursor CLI, OpenCode and Copilot CLI, each tested on streams written from its documentation and labelled experimental, not tested against the real CLI, in clara agents, start and work; custom agents run a trusted command template with no shell. On Windows a .cmd agent starts through cmd.exe escaped word by word.
