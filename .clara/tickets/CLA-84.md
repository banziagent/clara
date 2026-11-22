---
id: CLA-84
title: clara scan skips TODO inside strings
type: bug
status: todo
priority: p3
labels: [scan]
rank: i0ih
created: 2026-11-25T09:23:01Z
updated: 2026-11-25T09:23:01Z
---

scan reads comments by line, so a TODO inside a string literal is proposed too. The preview shows it before anything is made.

## Acceptance criteria

- [ ] A TODO inside a quoted string in JavaScript, Python and Go is not proposed.
