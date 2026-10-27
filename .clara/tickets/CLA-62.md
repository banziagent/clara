---
id: CLA-62
title: "The other agents: Codex, Gemini or Antigravity, Cursor, OpenCode, Copilot CLI and custom"
type: story
status: todo
priority: p1
labels: [m5, conductor]
epic: CLA-24
depends_on: [CLA-56]
rank: i0dl
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T12:16:24Z
---

An adapter for each agent D8 names, written from each one's documentation, and custom for any command a person trusts.

## Acceptance criteria

- [ ] Each adapter builds its command and reads its output into the normalised events, tested on streams written from its documentation
- [ ] Every adapter not run against the real CLI says so: experimental, not tested against the real CLI
- [ ] custom runs a command template from the config only once a person trusted it
