---
id: CLA-74
title: FORMAT.md's agent profile example names the adapter claude-code, but Clara's id is claude
type: chore
status: done
priority: p3
labels: [good-first-issue, docs]
rank: i0g9
created: 2026-11-25T08:52:43Z
updated: 2026-11-25T09:22:56Z
completed: 2026-11-25T09:22:56Z
---

The example profile under "Agent profiles" in `docs/FORMAT.md` says `adapter: claude-code`. The adapter registers as `claude` (`library/conductor/adapters/claude.ts`), and `claude-code` only works through an alias kept for that example (`library/conductor/route.ts`). A reader who copies the example gets a name no other page uses.

## Acceptance criteria

- [ ] The example in docs/FORMAT.md uses adapter: claude
- [ ] The table under it lists the adapter ids Clara knows: claude, codex, gemini, antigravity, cursor, opencode, copilot and custom
