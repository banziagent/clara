# Clara

**Jira tracks work. Clara ships it.**

Project management for software teams that work with coding agents. The board is a folder of
Markdown files in your repository, so there is no server, no database and no account. People
use the command line or a web board; agents use the same board over MCP, claim tickets, work
in their own git worktrees and hand their work in for review.

![Three agents working a board in the browser](docs/media/demo.gif)

> Clara is version 0.1.0 and not yet published to npm. Everything below is built and tested
> unless it says otherwise; [`docs/STATUS.md`](docs/STATUS.md) lists what exists, what is
> experimental and what is not built.

## Try it in ten seconds

```sh
npx clara-ipm demo
```

That works once `clara-ipm` is on npm; until then, use the steps from a clone below.
`clara demo` makes a throwaway project in a temporary folder and works its board with
scripted agents and Clara's real work loop: each agent claims a ticket and works in a worktree
of its own, one asks its lead a question, the checks fail once and pass on the second try, and
each ticket reaches review and is merged. The board opens in your browser, labelled a
simulation, until Ctrl-C. No keys, agent or model are needed, and nothing leaves your
machine.

To use it on your own repository (Node 22 or later):

```sh
npm install --save-dev clara-ipm
npx clara init           # makes .clara/ and asks what it needs
npx clara add "Send sign-in links" --points 3
npx clara serve          # the web board on 127.0.0.1
```

The package is `clara-ipm`; the command it installs is `clara`.

Until it is on npm, run it from a clone:

```sh
git clone https://github.com/sherwinvishesh/Clara.git && cd Clara
npm ci && npm run build
node dist/cli.js demo
```

In another repository, `node <path to Clara>/dist/cli.js init` and `serve` work the same way.

## The loop

**1. Plan.** Write the idea, and `clara plan` has an agent propose epics, stories with
acceptance criteria, sizes and dependencies. Nothing lands until you apply it.

![The backlog](docs/screenshots/backlog-1440-light.png)

**2. Start agents.** `clara work` hands ready tickets to the agents you named, each in its own
git worktree, in waves that respect dependencies and the limits you set. Running agents is
experimental: every adapter, Claude Code's included, has so far run only against Clara's
scripted stand-in.

![The board](docs/screenshots/board-1440-light.png)

**3. Answer what they ask.** An agent that is stuck blocks its ticket with a question. It shows
up under "Needs you", in `clara`, in the browser and in `clara inbox`.

![What needs you](docs/screenshots/needs-1440-light.png)

**4. Review.** A finished ticket arrives with its summary, its acceptance criteria, the result
of the board's checks and the diff. Approve it as a pull request or a local merge, send it
back, or reject it.

![A ticket](docs/screenshots/ticket-1440-light.png)

**5. See where you are.** The sprint with its burndown, insights, a forecast, and every change
in the activity log, which can replay the board as it stood at any moment.

![The sprint](docs/screenshots/sprint-1440-light.png)

## How it compares

Facts read from each project's own README and GitHub on 2026-11-25. Sources and the exact
wording are in [`docs/VERIFIED.md`](docs/VERIFIED.md#other-tools-read-2026-11-25). If one of
them is out of date, an issue saying so is welcome.

| | Clara | Backlog.md | Vibe Kanban | Multica |
|---|---|---|---|---|
| Where the board lives | Markdown files in your repository | Markdown files in your repository | Its own app, local or on its cloud | PostgreSQL, on its cloud or your servers |
| What you run | A command; the web board on demand | A command, with a terminal and web board | `npx vibe-kanban` | A server, a web app and a database, plus a daemon on each machine that runs agents |
| Starts and supervises agents | Yes, in git worktrees, with review before merge | Not described in its README | Yes, in workspaces | Yes, through its daemon |
| MCP for agents | Yes, 18 tools | Yes | Yes | Not described in its README |
| Sprints | Yes, with burndown and forecast | Milestones | Not described in its README | No, by its own README |
| Static export for Pages | Yes | Yes | Not described in its README | Not described in its README |
| Licence | Apache-2.0 | MIT | Apache-2.0 | Apache-2.0 with added conditions on hosting and branding |
| GitHub stars on 2026-11-25 | new | 7,486 | 28,812 | 57,840 |
| Note | Not yet published | | Its README says it is sunsetting | |

Jira and Linear are hosted services: the board lives on their servers, not in your repository,
and neither starts coding agents on your machine.

## How it works

```mermaid
flowchart LR
  subgraph repo["Your repository"]
    board[".clara/<br/>tickets, sprints, config,<br/>activity log"]
    code["Your code"]
  end
  you["You"] -- "command line" --> lib
  you -- "browser" --> serve["127.0.0.1 only<br/>clara serve"] --> lib
  agent["Coding agent<br/>(Claude Code, Codex, ...)"] -- "MCP" --> mcp["clara mcp"] --> lib
  lib["Clara library<br/>one set of operations,<br/>one set of rules"] --> board
  work["clara work"] -- "starts, in a git worktree" --> agent
  agent -- "commits" --> code
  ci["GitHub Action"] -- "validate, sync, routines" --> board
```

Every way in, the command line, the web board, MCP, REST and the TypeScript library, calls
the same operations, which apply the same rules and write the same files. Each change is one
line in an append-only activity log, so `git merge` keeps both sides, and `clara doctor`
repairs what a merge leaves behind, such as one ticket number used on two branches.

## What Clara can and cannot do on your machine

- **It reads and writes inside your repository**, under `.clara/`, and its own cache under
  `CLARA_HOME` (`~/.clara-pm` by default). Paths from the board are checked, and links out of
  the repository are refused.
- **It runs nothing from a repository until you trust it.** The board's checks, setup commands
  and custom agents run only after a person says yes in a terminal; a changed command asks
  again. An agent cannot grant trust.
- **Agents run with their own controls.** Clara starts Claude Code with a guarded permission
  profile by default, in a worktree of its own, and refuses the profile with no limits. Each
  other agent runs under its own sandbox or policy for that run.
- **The web board listens on 127.0.0.1 only**, with a fresh key each start, and shows ticket
  text as text: no scripts, no raw HTML, images only from your board.
- **It sends nothing unless you set it up.** No telemetry. The network is used only for what
  you configure: git when you sync, webhooks you trust, `gh` when you approve work as a pull
  request, and GitHub when you use the hosted board. The agents you start use the network as
  they do on their own.
- **It does not push for you** unless you ask (`clara sync --push`, or approving as a pull
  request).

[`docs/SECURITY-MODEL.md`](docs/SECURITY-MODEL.md) has the full model and the tests behind it.

## Set up your agent

```sh
npx clara setup claude     # or codex, cursor, gemini, antigravity, opencode, copilot
```

This writes Clara's MCP server into the agent's settings, Clara's skill where it reads skills,
and a short block about the board into `CLAUDE.md`, `AGENTS.md` or `GEMINI.md`. Running it
again changes nothing; `--dry-run` shows what it would write.

| Agent | State |
|---|---|
| Claude Code | Done. The server it writes was started and connected by Claude Code 2.1.327; there is also a Claude Code plugin with `/clara:plan`, `/clara:next`, `/clara:standup` and `/clara:review` |
| Codex, Cursor, Gemini CLI, Antigravity, OpenCode, Copilot CLI | Experimental: built from each tool's documentation, not yet tried against the real program |
| Anything else with a command line | A custom agent in the board's config, trusted like the checks |

`clara agents` shows which agent programs are installed, signed in, and ready to start.

## Hosting

Clara needs no server. When a team wants one shared board in the browser:

- **The hosted board**: deploy the same web board on Vercel or any host that runs a `fetch`
  handler. People sign in with GitHub, and every read and write is a GitHub API call made with
  their own token, so the repository stays the only storage. See
  [`docs/HOSTED.md`](docs/HOSTED.md). Built and tested against a stand-in for GitHub; not yet
  deployed.
- **A read-only board on GitHub Pages**: `clara export --static` writes the board, sprint,
  graph, activity and insights views as static files.
- **The GitHub Action**: checks the board on pull requests, moves a ticket to done when a
  commit that closes it lands, makes routine tickets on a schedule and posts digests.
  `clara github setup` writes the workflows. They run the published package, so they wait
  for the first release, and have so far run only in tests.

## Clara's roadmap is a Clara board

Clara was built using its own board, in [`.clara/`](.clara). Its next tickets, sprints and
history are there. `pages.yml` publishes the landing page in `site/`, these docs as HTML and
the board under `board/`, once GitHub Pages is turned on for the repository.

## More

- [Getting started](docs/GETTING-STARTED.md), [concepts](docs/CONCEPTS.md) and the
  [FAQ](docs/FAQ.md)
- Reference: [commands](docs/CLI.md), [MCP tools](docs/MCP.md), [REST](docs/REST.md),
  [the file format](docs/FORMAT.md), [queries](docs/QUERY.md)
- How it was built: [the brief](docs/SPEC.md), [decisions](docs/DECISIONS.md),
  [status](docs/STATUS.md), [evidence per milestone](docs/EVIDENCE/)
- [Contributing](CONTRIBUTING.md) and the [security policy](SECURITY.md)

Licensed under [Apache-2.0](LICENSE).
