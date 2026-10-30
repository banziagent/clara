---
id: CLA-66
title: The keyboard journey lost its live stream once under the full CI run
type: bug
status: backlog
priority: p2
labels: [tests, web]
rank: i0eh
created: 2026-11-18T14:32:36Z
updated: 2026-11-18T14:32:36Z
---

At f692efc the e2e test 'a morning on the board by keyboard alone' failed twice in one full `npm run ci` (the first try and its retry): the page showed 'Lost touch with clara serve', so Tab never reached Answer. The same commit then passed the full run, and the e2e gate alone three times. The trace was overwritten by the next run.

The stream ends only when the server closes it or the fetch breaks; nothing on the server times it out. Next time it fails, keep `test-results/e2e/*keyboard*/trace.zip` and look at how `/api/events` ended.

## Acceptance criteria

- [ ] The cause is found from a trace, or the test is shown to hold across 20 full runs
- [ ] If the page can lose its stream under load, it recovers before a person notices, with a test
