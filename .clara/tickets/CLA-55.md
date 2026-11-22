---
id: CLA-55
title: The web and e2e gates, and the screenshot rounds
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m4, web, ci]
epic: CLA-23
rank: i0c1
created: 2026-11-18T05:30:22Z
updated: 2026-11-18T12:41:40Z
started: 2026-11-18T12:38:03Z
completed: 2026-11-18T12:41:40Z
---

scripts/build-web.mjs --check holds the size budgets, scripts/e2e.mjs runs the browser journeys with axe against a real clara serve, and npm run screenshots takes every view at 1440, 1024 and 390, light and dark, for two review rounds.

## Acceptance criteria

- [x] The first load is at most 100 KB gzipped and every lazy chunk at most 60 KB
- [x] The journeys pass in Chromium with zero serious axe violations
- [x] docs/screenshots holds the final round, and the review notes are in EVIDENCE

## Handoff

The web gate holds 69.6 KB first load and 26.8 KB for Markdown. The 41 journeys pass in Chromium with axe clean in both themes, in a clean checkout of 850bef3. docs/screenshots holds round two, and docs/EVIDENCE/M4.md has both rounds' notes and the fresh-eyes review with its nine fixes. Left: the first hosted run, whose Linux baselines are looked at and committed.
