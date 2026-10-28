---
id: CLA-55
title: The web and e2e gates, and the screenshot rounds
type: story
status: in_progress
priority: p1
assignee: agent:claude
labels: [m4, web, ci]
epic: CLA-23
rank: i0c1
created: 2026-11-18T05:30:22Z
updated: 2026-11-18T12:38:03Z
started: 2026-11-18T12:38:03Z
---

scripts/build-web.mjs --check holds the size budgets, scripts/e2e.mjs runs the browser journeys with axe against a real clara serve, and npm run screenshots takes every view at 1440, 1024 and 390, light and dark, for two review rounds.

## Acceptance criteria

- [ ] The first load is at most 100 KB gzipped and every lazy chunk at most 60 KB
- [ ] The journeys pass in Chromium with zero serious axe violations
- [ ] docs/screenshots holds the final round, and the review notes are in EVIDENCE
