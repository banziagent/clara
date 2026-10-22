---
id: CLA-51
title: "The web app's shell: tokens, routes, palette, keys and needs you"
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m4, web]
epic: CLA-23
rank: i0b5
created: 2026-11-18T05:30:22Z
updated: 2026-11-18T08:59:14Z
started: 2026-11-18T06:17:41Z
completed: 2026-11-18T08:59:14Z
---

The frame every view lives in: the design tokens from docs/DESIGN.md, the header with the needs-you counter, routing, the Cmd/Ctrl-K command palette, single-key shortcuts listed on ?, light and dark themes, and a client interface over HTTP.

## Acceptance criteria

- [x] Tokens match docs/DESIGN.md and text meets AA contrast in both themes
- [x] The palette finds tickets and commands, and every action has a key listed on ?
- [x] The needs-you counter collects blockers, reviews and mentions, and a blocker is answered with one click and one text box

## Handoff

Shell, header, palette, keys, themes and the HTTP client are built, with the filter's autocomplete and the needs-you view: questions, reviews and mentions answered in place through one shared reply box (components/reply.tsx). The count follows the live board (lib/needs.ts). Choosing a ticket sets its address; the panel that shows it is CLA-53.
