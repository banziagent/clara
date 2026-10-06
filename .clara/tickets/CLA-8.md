---
id: CLA-8
title: The renumber warning skips duplicate links
type: bug
status: done
priority: p3
points: 1
assignee: agent:claude
labels: [m2, doctor]
epic: CLA-1
rank: i01l
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T18:55:12Z
started: 2026-11-17T18:53:51Z
completed: 2026-11-17T18:55:12Z
---

After a merge renumbers a ticket, doctor warns about tickets that point at the number now owned by the older one. It looks at epic, parent, depends_on and relates, but not `links.duplicates`.

## Acceptance criteria

- [x] A ticket that marks a renumbered one as a duplicate is named in the warning
- [x] A regression test covers it

## Handoff

referencesOf(ticket) lists epic, parent, depends_on, relates and duplicates beside renamed(); the warning uses it. doctor.test 'names a ticket that marks a renumbered one as its duplicate (CLA-8)'; dropping duplicates from the helper fails it.
