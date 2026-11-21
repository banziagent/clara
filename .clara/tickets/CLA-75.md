---
id: CLA-75
title: clara runs takes --limit but not -n, unlike clara log and clara next
type: task
status: todo
priority: p3
labels: [good-first-issue, cli]
rank: i0gh
created: 2026-11-25T08:52:46Z
updated: 2026-11-25T08:52:46Z
---

`clara log` and `clara next` take `-n, --limit <n>`; `clara runs` takes only `--limit <n>`. The flags are declared in `cli/commands.ts`. Give `clara runs` the same short flag so the three read alike.

## Acceptance criteria

- [ ] clara runs -n 5 shows at most five runs, as clara runs --limit 5 does
- [ ] docs/CLI.md is regenerated, and the CLI tests cover the short flag
