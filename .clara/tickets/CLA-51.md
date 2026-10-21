---
id: CLA-51
title: "The web app's shell: tokens, routes, palette, keys and needs you"
type: story
status: in_progress
priority: p1
assignee: agent:claude
labels: [m4, web]
epic: CLA-23
rank: i0b5
created: 2026-11-18T05:30:22Z
updated: 2026-11-18T08:40:47Z
started: 2026-11-18T06:17:41Z
---

The frame every view lives in: the design tokens from docs/DESIGN.md, the header with the needs-you counter, routing, the Cmd/Ctrl-K command palette, single-key shortcuts listed on ?, light and dark themes, and a client interface over HTTP.

## Acceptance criteria

- [ ] Tokens match docs/DESIGN.md and text meets AA contrast in both themes
- [ ] The palette finds tickets and commands, and every action has a key listed on ?
- [ ] The needs-you counter collects blockers, reviews and mentions, and a blocker is answered with one click and one text box

## Handoff

Shell, header, palette, keys, themes and the HTTP client are built and the board view ships on them. Still to do: the filter's autocomplete list in the header, and the needs view that turns on the header's counter.
