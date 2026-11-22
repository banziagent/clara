---
id: CLA-4
title: JSON Schemas accept files Clara refuses
type: bug
status: done
priority: p2
points: 3
assignee: agent:claude
labels: [m2, format]
epic: CLA-1
rank: i00p
created: 2026-11-17T18:06:18Z
updated: 2026-11-17T18:35:07Z
started: 2026-11-17T18:17:41Z
completed: 2026-11-17T18:35:07Z
---

`jsonSchemas()` (library/model/schemas.ts) converts the zod shapes, but the refinements do not survive the conversion: ids, slugs, ranks and dates are checked by zod code the JSON Schema cannot express. An editor using the published schema accepts a file Clara then refuses. The doc comment also says a title of 404 is forgiven; check that it is.

## Acceptance criteria

- [x] Each refinement that can be a pattern or a bound becomes one in the published schema
- [x] A property test: every file the schema accepts, Clara reads, for generated tickets, configs and sprints
- [x] The doc comment says what is forgiven, and a test shows it

## Handoff

Every field rule is a pattern in the schemas; front matter schemas refuse prototype keys; config version bounded (2832fd6). zod 4 already counts length in code points, as JSON Schema does; emoji tests at each limit pin it.
