---
id: CLA-21
title: clara setup <agent>
type: story
status: in_progress
priority: p1
points: 5
assignee: agent:claude
labels: [m3, agents, cli]
epic: CLA-14
depends_on: [CLA-19]
rank: i04h
created: 2026-11-17T18:06:21Z
updated: 2026-11-18T01:20:40Z
started: 2026-11-18T01:20:40Z
---

Writes the MCP entry, the skill and a marked block in AGENTS.md or CLAUDE.md for Claude Code, Codex, Cursor, Gemini/Antigravity, OpenCode and Copilot CLI. Project-level unless --global. Agents whose format could not be confirmed get printed steps instead, and say so.

## Acceptance criteria

- [ ] Each writer is tested against a fixture of the agent's real config
- [ ] Running setup twice changes nothing the second time
- [ ] A hand-edited file outside the marked block is left alone
