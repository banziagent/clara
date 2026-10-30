---
id: CLA-57
title: "The fake agent: every path a run can take, without spending"
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m5, conductor, tests]
epic: CLA-24
depends_on: [CLA-56]
rank: i0ch
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T14:25:01Z
started: 2026-11-18T14:13:47Z
completed: 2026-11-18T14:25:01Z
---

E1's fake agent: a small script that takes Claude Code's flags, speaks its stream, and works the board through the MCP config it is handed, so the whole conductor is tested with nothing installed and nothing spent.

## Acceptance criteria

- [x] It succeeds, fails the checks then fixes them, blocks with a question, asks for a permission, hangs, crashes, and goes over its budget, as told
- [x] It calls Clara's tools through the MCP server named in the config it is given, as a real agent would
- [x] It lives in test/fixtures and never ships

## Handoff

Built test/fixtures/fake-agent.mjs: takes the Claude Code adapter's flags, refuses unknown ones and stream-json without --verbose, keeps a session across --resume with cumulative spend, decides permissions from the adapter's settings and asks the --permission-prompt-tool through MCP, and works the board through the clara mcp named in --mcp-config. Modes: succeed, fix, fail, block, permission, hang, stubborn, crash, budget, turns, idle (FAKE_AGENT_MODE, or FAKE_AGENT_MODES by ticket). test/helpers/agents.ts gives fakeClaude() and claraMcpFromSource(). test/integration/fake-agent.test.ts covers every mode through the adapter's command and parser in a real linked worktree; the permission bridge is proven against a stand-in until clara_permission lands in CLA-47. Found on the way: the parser now shows paths relative to the folder the agent reports (macOS /var vs /private/var).
