---
id: CLA-4
title: JSON Schemas accept files Clara refuses
type: bug
status: in_progress
priority: p2
points: 3
assignee: agent:claude
labels: [m2, format]
epic: CLA-1
rank: i00p
created: 2026-11-17T18:06:18Z
updated: 2026-11-17T18:17:41Z
started: 2026-11-17T18:17:41Z
---

`jsonSchemas()` (library/model/schemas.ts) converts the zod shapes, but the refinements do not survive the conversion: ids, slugs, ranks and dates are checked by zod code the JSON Schema cannot express. An editor using the published schema accepts a file Clara then refuses. The doc comment also says a title of 404 is forgiven; check that it is.

## Acceptance criteria

- [ ] Each refinement that can be a pattern or a bound becomes one in the published schema
- [ ] A property test: every file the schema accepts, Clara reads, for generated tickets, configs and sprints
- [ ] The doc comment says what is forgiven, and a test shows it
