---
id: CLA-71
title: "The static board: clara export --static"
type: story
status: done
priority: p1
labels: [m7, github]
epic: CLA-26
rank: i0fl
created: 2026-11-20T01:28:58Z
updated: 2026-11-25T09:22:55Z
completed: 2026-11-25T09:22:55Z
---

A self-contained, read-only site with a snapshot of the board, for a public roadmap on GitHub Pages.

## Acceptance criteria

- [ ] Writes a site of plain HTML and CSS: the board, the roadmap by epic, and a page for each ticket, with no script and nothing loaded from another host
- [ ] Ticket text is rendered by the same safe Markdown as the browser, and the pages pass axe
- [ ] The export of a fixture board is compared to a snapshot
