---
id: CLA-77
title: Run the browser journeys in Firefox and write down what fails
type: spike
status: backlog
priority: p3
labels: [good-first-issue, web, tests]
rank: i0gx
created: 2026-11-25T08:53:14Z
updated: 2026-11-25T08:53:14Z
---

The Playwright journeys in `test/e2e/` run in Chromium only (`test/e2e/playwright.config.ts`); docs/STATUS.md lists Firefox and Safari as not tried. Run them once in Firefox and report what breaks, so we know whether the web app needs fixes there before launch. Screenshot comparisons can be left out: their baselines are per system and per browser.

## Acceptance criteria

- [ ] Every journey but the screenshot comparison has been run in Firefox, and each failure is filed as its own bug ticket with what it shows
- [ ] A comment on this ticket says how the run was made, so someone can repeat it
