---
id: CLA-67
title: "Linking: commits and branches that name a ticket"
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m7, github]
epic: CLA-26
rank: i0ep
created: 2026-11-20T01:28:57Z
updated: 2026-11-25T09:22:52Z
started: 2026-11-20T01:29:08Z
completed: 2026-11-25T09:22:52Z
---

D12's linking: git's history is read with fixed arguments and no network, and a commit or branch that names a ticket is linked to it, shown on the ticket in the terminal and in the browser.

## Acceptance criteria

- [ ] A commit whose message names a ticket, and a branch whose name does in any case, are linked to it, from local branches and remote-tracking ones
- [ ] clara show and the ticket view list a ticket's commits and branches
- [ ] Tested against real temporary repositories, with nothing fetched
