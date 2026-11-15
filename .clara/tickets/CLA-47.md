---
id: CLA-47
title: The clara_permission tool for dispatched runs
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m5, mcp]
epic: CLA-24
depends_on: [CLA-59]
rank: i0a9
created: 2026-11-18T00:33:34Z
updated: 2026-11-20T01:39:38Z
started: 2026-11-19T06:19:05Z
completed: 2026-11-20T01:39:38Z
---

D5 names clara_permission, shown only inside runs the conductor dispatches, so a guarded agent can ask a person before it does something its policy does not allow. It needs the run and its policy (D8, D9), so it comes with the conductor. Left out of the first sixteen tools (D-073).

## Handoff

Done (D-107): clara_permission is offered only to runs the conductor starts in guarded mode, through the bridge; a tool the run's rules do not allow is put to a person, shown by clara start, clara work, clara runs and the page's needs-you, and answered with clara allow or clara deny or Allow and Deny in the browser. Only a person answers, at most three wait per run, ten minutes each, and what is left when the agent stops is denied.
