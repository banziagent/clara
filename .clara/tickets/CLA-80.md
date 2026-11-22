---
id: CLA-80
title: Direct mode, the web board talking to GitHub from the browser
type: story
status: todo
priority: p2
labels: [hosted]
rank: i0hl
created: 2026-11-25T09:22:59Z
updated: 2026-11-25T09:22:59Z
---

D13's direct mode: the web app talking to GitHub from the browser with a pasted token, servable from GitHub Pages. D-140 left it out: the library bundled for the browser is 165 KB gzipped, against a 60 KB budget for a lazy chunk.

## Acceptance criteria

- [ ] The browser's schemas use zod/mini, and a smaller frontmatter reader and writer passes the format's round-trip tests.
- [ ] The direct-mode chunk fits the 60 KB budget, which is not raised.
