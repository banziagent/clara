---
id: CLA-21
title: clara setup <agent>
type: story
status: done
priority: p1
points: 5
assignee: agent:claude
labels: [m3, agents, cli]
epic: CLA-14
depends_on: [CLA-19]
rank: i04h
created: 2026-11-17T18:06:21Z
updated: 2026-11-18T04:38:06Z
started: 2026-11-18T01:20:40Z
completed: 2026-11-18T04:38:06Z
---

Writes the MCP entry, the skill and a marked block in AGENTS.md or CLAUDE.md for Claude Code, Codex, Cursor, Gemini/Antigravity, OpenCode and Copilot CLI. Project-level unless --global. Agents whose format could not be confirmed get printed steps instead, and say so.

## Acceptance criteria

- [x] Each writer is tested against a fixture of the agent's real config
- [x] Running setup twice changes nothing the second time
- [x] A hand-edited file outside the marked block is left alone

## Handoff

Built: cli/setup.ts (seven agents, project and --global, plan before write, UNSAFE_EDIT with manual steps) and cli/config-edit.ts (JSONC entry edits that keep comments and layout, marked blocks in Markdown and TOML). Goldens of each agent's files before and after in test/fixtures/setup; a second run changes no byte or file time; hand edits outside the block kept. Decisions D-080 to D-082. Claude Code started the .mcp.json server it writes (clientInfo claude-code 2.1.327); the six others are labelled experimental. Next: CLA-22, the plugin in a real Claude Code.
