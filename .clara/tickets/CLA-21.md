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
updated: 2026-11-18T01:22:32Z
started: 2026-11-18T01:20:40Z
---

Writes the MCP entry, the skill and a marked block in AGENTS.md or CLAUDE.md for Claude Code, Codex, Cursor, Gemini/Antigravity, OpenCode and Copilot CLI. Project-level unless --global. Agents whose format could not be confirmed get printed steps instead, and say so.

## Acceptance criteria

- [ ] Each writer is tested against a fixture of the agent's real config
- [ ] Running setup twice changes nothing the second time
- [ ] A hand-edited file outside the marked block is left alone

## Handoff

Not started in code. Plan, from docs/VERIFIED.md Part 2: one target per agent (claude, codex, cursor, gemini, antigravity, opencode, copilot), each with its project MCP file, skill folder and instructions file. claude: .mcp.json, .claude/skills/clara, CLAUDE.md. codex: .codex/config.toml as a '# clara:begin/end' TOML block, refusing when [mcp_servers.clara] exists outside it. cursor: .cursor/mcp.json with type stdio. gemini: .gemini/settings.json and GEMINI.md. antigravity: .agents/mcp_config.json. opencode: opencode.json mcp.servers.clara (type local, command array), with printed steps for the V1 shape. copilot: .github/mcp.json (type local, tools ['*']); .mcp.json would clash with Claude Code. The others share .agents/skills/clara and the AGENTS.md block. Actor per agent: --as agent:<id>. Skill files come from mainSkillFiles(), with a 'written by clara setup' note instead of GENERATED. queries.md is read from the package's plugin/skills/clara. The JSON writers change only Clara's entry, and leave the file alone when it is already equal. For claude --global, print the plugin install and claude mcp add --scope user steps (~/.claude.json is not confirmed). Use before/after fixtures under test/fixtures/setup, a second run that is byte-identical, and a hand edit kept. Once setup exists, BLOCK_BEGIN may name clara setup.
