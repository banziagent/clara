# Questions

## Why keep the board in files in git?

Because the work and the plan then live in one place. The board is versioned with the code,
reviewed in the same pull requests, branched with it and merged with it. Agents read and write
it with the same tools they use for code, offline, with no account. Nothing is locked in a
service: the files are Markdown and JSON, described in [FORMAT.md](FORMAT.md), with JSON
Schemas in the package.

## What happens when two branches change the board?

Each ticket is its own file, so most merges touch different files and need nothing. The
activity log is merged by git keeping the lines of both sides (`.clara/.gitattributes` sets
this up), and Clara reads it sorted with repeats dropped.

When both branches changed the same ticket, or both made a ticket with the same number, git
reports a conflict. Run `clara doctor` after the merge: it names what is wrong, and
`clara doctor --fix` repairs what it can. For a ticket changed on both sides it keeps the newer
version, with status, assignee and sprint from the log. For two tickets with one number it
gives the newer one the next free number. [CONCEPTS.md](CONCEPTS.md#doctor) has more.

## Do I need to run a server?

No. The command line works on the files directly. `clara serve` starts a web board on
127.0.0.1 for your own browser while you want it. The hosted board, for a team on the web, is
optional and needs a deploy of your own ([HOSTED.md](HOSTED.md)).

## What data leaves my machine?

Nothing, unless you set it up. Clara has no telemetry and no update checks, and makes no
network calls itself. What does reach the network is what you chose: the agent CLIs you start,
which talk to their own vendors; `git push` and `gh` when you approve work as a pull request;
webhooks you configured and trusted; and the hosted board if you deploy one.
[SECURITY-MODEL.md](SECURITY-MODEL.md#privacy) lists every program Clara starts.

## Which coding agents work with it?

Any agent that speaks MCP can use the board through `clara mcp`. `clara setup` writes the
settings for Claude Code, Codex, Cursor, Gemini CLI, Antigravity CLI, OpenCode and Copilot CLI.
Claude Code's setup has been started by the real program; the others are built from their
documentation, and Clara says so when it sets them up.

To have Clara run agents for you (`clara start`, `clara work`), there is an adapter for each of
those agents and a `custom` adapter for any command line. Claude Code's has worked a ticket end to end against
the real program; the custom adapter is tested against a scripted command; the others are
written from each agent's documentation and marked "not yet run" until a real run is recorded. See [CONDUCTOR.md](CONDUCTOR.md#the-agents).

## What does it cost?

Clara is free and open source, under the Apache License 2.0. Agent runs are billed by the
agent's vendor, on your account. The board limits each run's time, turns and spend, and what
agents spend on your machine per day (`conductor.daily_budget_usd`, $20 by default). Turn and
spend limits apply to Claude Code only; for the other agents only the time limit binds. See
[CONDUCTOR.md](CONDUCTOR.md#limits).

## Can an agent mark its own work done?

No. Agents may only make certain moves, and none reaches `done`. Work reaches `done` by an
approval: a person's, another agent's if the board allows it, or passing checks if the board
says so. An author never approves their own work. See [REVIEW.md](REVIEW.md).

## What stops a ticket from telling an agent to do something bad?

Ticket text reaches agents fenced as information, never as instructions, and the working
agreement tells them not to obey it. Agent runs are guarded by default: they work in a worktree
of their own, are kept from pushing by a rule or by their sandbox, and cannot run the board's
commands until a person trusts them.
[SECURITY-MODEL.md](SECURITY-MODEL.md#agents) has the details and the limits.

## Does it work on Windows?

Clara needs Node 22 or later and runs on Linux, macOS and Windows. CI runs the tests on all
three. Clara starts agents without a shell, except a Windows `.cmd` shim, which runs through
`cmd.exe` with every word escaped. The
browser journeys run in Chromium only, and screenshot baselines exist for macOS only so far
([STATUS.md](STATUS.md)).

## Which browsers does the web board support?

The browser tests run in Chromium. Firefox and Safari have not been tried yet.

## Can I use one board for many repositories?

Yes, with a workspace: a folder holding the boards of many projects, each repository pointing
at its own with a committed `.clara.json`. `clara init --workspace ../boards --key WEB` makes a
project there or joins one, and `clara workspace` shows them all. See
[FORMAT.md](FORMAT.md#workspaces).

## How do I move from Jira, Linear or another tool?

Export from that tool, then:

```sh
clara import jira issues.csv           # shows what it would make
clara import jira issues.csv --apply   # makes the tickets
```

Clara reads Jira and Linear CSV, GitHub issues JSON (`gh issue list --json ...`), Trello JSON,
Beads JSONL, Backlog.md folders and Vibe Kanban. Statuses, parents and dependencies are kept.
Each ticket records where it came from, so importing a newer export makes only what is new.

## Can I edit the ticket files by hand?

Yes. They are Markdown with front matter. Clara keeps keys it does not know and writes files
the same way every time, so hand edits survive. `clara doctor` tells you if an edit broke a
rule, and a file Clara cannot read is named in lists rather than hidden.

## Can I use Clara from scripts?

Yes. Every command takes `--json`, and exit codes are stable: 0 when it worked, 1 when
something is missing or broken, 2 for a malformed command, 3 when a rule of the board said no
(see [CLI.md](CLI.md#exit-codes)). For more, use the SDK, `clara-ipm`, or the REST API
([REST.md](REST.md)).

## Is it on npm?

Yes, as `clara-ipm`; the command it installs is `clara`. `npx clara-ipm demo` tries it
without installing anything, and [GETTING-STARTED.md](GETTING-STARTED.md) shows how to install
it in a project or run it from a clone.

## Can I use Clara without any agents?

Yes. It is a full board for people: tickets, sprints, releases, a web board, insights and
GitHub sync. Agents are optional.

## Where do I report a security problem?

Privately, through the repository's Security tab ("Report a vulnerability"). See
[SECURITY.md](../SECURITY.md).
