---
id: CLA-78
title: Add the Claude Code plugin's icon
type: chore
status: todo
priority: p3
labels: [good-first-issue, plugin, design]
rank: i0h5
created: 2026-11-25T08:53:17Z
updated: 2026-11-25T08:53:17Z
---

Claude Code validates the plugin in `plugin/` with the warning `ICON_MISSING`. docs/LAUNCH-CHECKLIST.md step 5 asks for a square PNG, 512 to 2048 pixels a side and under 2 MB, at `plugin/.claude-plugin/icon.png`, added before the plugin is first listed, since the listing takes the icon only then. It should follow docs/DESIGN.md: its colours and its plain shapes.

## Acceptance criteria

- [ ] plugin/.claude-plugin/icon.png exists, square, 512 to 2048 pixels a side, under 2 MB
- [ ] It uses the colours of docs/DESIGN.md and reads at 32 pixels
- [ ] npm run package still passes, and the icon ships in the package
