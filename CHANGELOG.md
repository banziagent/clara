# Changelog

All notable changes to Clara. The format follows [Keep a Changelog](https://keepachangelog.com),
and versions follow [Semantic Versioning](https://semver.org). Once releases begin, this file
is written by release-please from the commit history.

## Unreleased

### Added

- Project foundations: TypeScript in strict mode, the build, the test runner with a coverage
  gate, performance and size budgets, and `npm run ci`, which runs every gate CI runs.
- `clara --version`.
- The library, importable as `clara` (runs anywhere) and `clara/node` (adds disk storage):
  - the model of tickets, sprints, releases, agents, views and events, with JSON Schemas
    published as `clara/schemas/<name>.schema.json` that state Clara's own rules, so a file
    a schema accepts is a file Clara reads;
  - the `.clara` file format: Markdown with front matter and a JSON Lines activity log,
    written deterministically, read back exactly, with unknown keys kept and format
    migrations;
  - memory storage, and disk storage with a cross-process lock, a journal that finishes or
    discards a commit a crash interrupted, and paths that cannot leave `.clara`;
  - the rules of the board: one holder per claim, dependencies, readiness, review modes,
    ranks, epics, sprints and mentions;
  - the query language, from `status:todo` to `is:ready label:auth updated<7d sort:-priority`;
  - 45 operations in one registry, each with an input schema, retried on conflict and
    recorded in the activity log, which replays to the board and can undo;
  - doctor, which finds and repairs what a merge or a hand edit broke.
