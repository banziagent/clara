---
id: CLA-6
title: Event data mixes counts and lists under the same key
type: bug
status: in_progress
priority: p2
points: 2
assignee: agent:claude
labels: [m2, format]
epic: CLA-1
rank: i015
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T18:45:31Z
started: 2026-11-17T18:45:31Z
---

`repaired` with `fix: "ranks"` carries `tickets` as a count, where other events carry a list of ids; `migrated` carries `files` as a count, where `repaired` carries a list. A reader of the log cannot rely on a key meaning one thing. Pick one meaning per key, update FORMAT.md, and keep reading old lines.

## Acceptance criteria

- [ ] Each key in event data means one thing across every event kind, and FORMAT.md says what
- [ ] Logs written before the change still replay
