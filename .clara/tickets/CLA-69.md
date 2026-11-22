---
id: CLA-69
title: Git hooks that sync quietly
type: story
status: done
priority: p1
labels: [m7, github]
epic: CLA-26
depends_on: [CLA-68]
rank: i0f5
created: 2026-11-20T01:28:58Z
updated: 2026-11-25T09:22:54Z
completed: 2026-11-25T09:22:54Z
---

clara hooks install and uninstall: hooks that apply the rules after a commit or a merge, never failing one.

## Acceptance criteria

- [ ] post-commit and post-merge run clara sync quietly, without pulling or committing, and never fail the commit
- [ ] An existing hook keeps working, and uninstall removes only what Clara added
- [ ] A hooks path set in git's config is refused with the line to add by hand
