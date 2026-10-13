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
- The command line, `clara` (also installed as `clara-pm`), with a command for every board
  operation people use:
  - setting up and keeping a board well: `init`, `doctor --fix`, `migrate`, `config`, and
    completion scripts for bash, zsh and fish;
  - tickets from idea to done: `add`, `show`, `list` with the query language, `edit`, `move`,
    `claim`, `block` and `answer`, `comment`, `checkpoint`, `complete`, `link`, `rank`,
    `archive` and `restore`, `open` in your editor, and `undo`;
  - review: `approve`, `request-changes` and `reject`, and `verify`, which runs the board's
    checks on the current commit; with `review.mode: gates` the work is approved when they
    pass;
  - the flow of work: `next`, `board`, `inbox`, `standup`, `log`, `search` and `status`, and
    `clara` on its own for what needs you;
  - sprints and releases, from `sprint create` to `release ship`;
  - help for every command with an example, a suggestion for every typo, `--json` for
    scripts with errors as JSON on stderr, exit codes a script can rely on, colour that
    respects `NO_COLOR`, and `-C` to work on a board elsewhere.
- Trust for a board's commands: nothing a repository names runs until a person on this
  machine has read it and said yes with `clara trust`, and Clara asks again when a command
  changes. Agents cannot give trust.
- What a check prints is kept only when it fails, with secret values and token shapes hidden.
- The security model, `docs/SECURITY-MODEL.md`, with a test for each promise it makes, and
  `SECURITY.md` for reporting a problem.
- A release workflow a person starts, which runs every gate and publishes with provenance.
