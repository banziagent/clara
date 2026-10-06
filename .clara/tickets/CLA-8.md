---
id: CLA-8
title: The renumber warning skips duplicate links
type: bug
status: in_progress
priority: p3
points: 1
assignee: agent:claude
labels: [m2, doctor]
epic: CLA-1
rank: i01l
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T18:53:51Z
started: 2026-11-17T18:53:51Z
---

After a merge renumbers a ticket, doctor warns about tickets that point at the number now owned by the older one. It looks at epic, parent, depends_on and relates, but not `links.duplicates`.

## Acceptance criteria

- [ ] A ticket that marks a renumbered one as a duplicate is named in the warning
- [ ] A regression test covers it
