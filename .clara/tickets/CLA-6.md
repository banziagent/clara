---
id: CLA-6
title: Event data mixes counts and lists under the same key
type: bug
status: done
priority: p2
points: 2
assignee: agent:claude
labels: [m2, format]
epic: CLA-1
rank: i015
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T18:51:28Z
started: 2026-11-17T18:45:31Z
completed: 2026-11-17T18:51:28Z
---

`repaired` with `fix: "ranks"` carries `tickets` as a count, where other events carry a list of ids; `migrated` carries `files` as a count, where `repaired` carries a list. A reader of the log cannot rely on a key meaning one thing. Pick one meaning per key, update FORMAT.md, and keep reading old lines.

## Acceptance criteria

- [x] Each key in event data means one thing across every event kind, and FORMAT.md says what
- [x] Logs written before the change still replay

## Handoff

Renamed the keys that meant two things (via, ticked/unticked, total_points, setting/old_value/new_value, from_version/to_version, old_id, event_count); files and repaired-ranks tickets are lists. FORMAT.md has a table of what each key means and lists the older keys Clara still reads. replay.test replays one history written both ways and gets the same board. D-044.
