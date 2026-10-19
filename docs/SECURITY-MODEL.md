# Security model

Clara keeps a project's board as Markdown files in its own repository and is driven by people
and by coding agents. This page says what Clara protects, from whom, how, and which test proves
each claim. It covers the items of the build brief's D15, and it says plainly which are built
and which are not yet. To report a problem, see [`SECURITY.md`](../SECURITY.md).

## Who and what this is about

Clara runs on a developer's machine, with that person's rights. What it protects:

- **The machine.** Nothing a stranger wrote runs on it.
- **The files outside the board.** Clara reads and writes under `.clara/` only.
- **Secrets.** Tokens and keys never reach the board, which is committed and pushed.
- **The board's integrity.** Agents cannot finish work on their own say-so.
- **Privacy.** Nothing about the person or the project leaves the machine.

Who it is protected from:

- **Whoever wrote a repository you cloned.** They wrote its `.clara/config.yml`, which can
  name commands, and every ticket in it.
- **Whoever wrote a ticket's text.** That can be a person on another team, an issue imported
  from a stranger, or an agent that read something hostile. Ticket text is treated as hostile
  everywhere it is shown.
- **An agent steered by what it read.** Agents act through the same operations as people,
  under rules they cannot switch off.
- **A web page open in the same browser.** This matters once the local board server exists.
  It is not built yet; see below.
- **The supply chain.** That covers the packages Clara is built from, the actions that build
  and release it, and whoever controls a tag or a registry entry.

Out of scope: a person who already controls the machine or the user account, and a
repository's maintainers acting through its normal permissions. Clara has no server and no
accounts of its own, so there is no service to attack.

## The items

| Item | State | Enforced in | Tested in |
|---|---|---|---|
| [Paths](#paths) | Built. Attachments come with M10. | `library/storage/paths.ts`, `library/model/ids.ts`, `library/storage/fs.ts` | `test/security/paths.test.ts` |
| [Commands](#commands) | Built. The hosted app comes with M8. | `library/conductor/trust.ts`, `cli/gates.ts` | `test/security/commands.test.ts` |
| [Content in the terminal](#content) | Built. Markdown in the browser comes with M4. | `cli/colour.ts` | `test/security/terminal.test.ts` |
| [Secrets in what checks print](#secrets) | Built | `library/conductor/redact.ts` | `test/security/secrets.test.ts` |
| [Agent settings](#agent-settings) | Built | `cli/setup.ts`, `cli/config-edit.ts`, `mcp/channels.ts` | `test/integration/cli-setup.test.ts`, `test/security/launcher.test.ts` |
| [Agents](#agents) | Built: the review gate, trust, fencing, MCP identity, what an agent may edit. The conductor's guards come with M5. | `library/rules/`, `library/ops/`, `library/context/`, `mcp/server.ts`, `cli/gates.ts` | `test/property/ops.property.test.ts`, `test/unit/context/render.test.ts`, `test/unit/ops/tickets.test.ts`, `test/unit/mcp/tools.test.ts`, `test/integration/mcp.test.ts`, `test/conformance/mcp.ts` |
| [Supply chain](#supply-chain) | Built. Publishing is a person's step. | `package.json`, `package-lock.json`, `.github/workflows/` | `test/security/supply-chain.test.ts`, `scripts/pack-smoke.mjs` |
| [Privacy](#privacy) | Built | the whole package | `test/security/privacy.test.ts` |
| [Local server](#local-server) | Not built (M4) | | |
| [Tokens](#tokens) | Not built (M7, M8) | | |

"Built" means the behaviour exists, has a test under `test/security/` (or the one named), and
runs in `npm run ci` on every change.

## Paths

**Rule.** Ids, view names and every path the board uses are validated. No input reaches
outside `.clara/`.

- A ticket id is a key and a number (`WEB-12`), or a bare number. A view name is made of
  file-name characters only. Anything else is refused before it is used as a path, and the
  refusal says which characters are allowed.
- Storage builds every path from validated parts. It refuses absolute paths, `..`, backslashes
  and Clara's private folders. The disk adapter refuses to follow a symbolic link anywhere
  inside `.clara`, and refuses a `.clara` that is itself a link. A cloned repository cannot
  point Clara's writes at `~/.ssh`.

**Tested by** driving the CLI the way a stranger's input arrives: hostile ids and names at
every command that takes one, and repositories whose `.clara` or whose files inside it are
links.

**Not built.** Attachment names (D14, M10).

## Agent settings

**Rule.** `clara setup <agent>` writes outside `.clara`, into files a coding agent shares with
the people who use it, so it writes only what it names and only what is Clara's.

- The agent is one of a fixed list, and each agent's paths are fixed in the code. No other
  input becomes part of a path. Without `--global` every path is inside the repository; with
  it, inside the home folder, which comes from `HOME` or `USERPROFILE` and is never guessed.
- A link is followed only when it stays inside the repository, or the home folder (or the
  folder `CODEX_HOME` or `COPILOT_HOME` names). A link that leads out, a link that leads
  nowhere, or a folder where a file should be stops the run.
- Each change is Clara's entry in a JSON or TOML file, Clara's block of lines between two
  markers, or a file in Clara's own skill folder. Comments, other entries, indentation and
  line endings stay as they were. A file Clara cannot read for sure, such as JSON with a
  mistake in it, a block with one marker missing, or a TOML table of the same name that a
  person wrote, is refused rather than guessed at.
- Every file is planned before any is written, so one refusal writes nothing at all. Each
  file is written whole: a new file beside it, renamed over it, with its permissions kept.
- What it writes is Clara's own text: the working agreement, the guide and the server's
  command. No ticket text reaches an agent's instructions file this way.
- A skill folder named `clara` is rewritten only when Clara wrote it: its `SKILL.md` carries
  the note `clara setup` leaves, or the plugin's, or nothing is there yet. A skill of that
  name a person wrote stops the run, which writes nothing (D-082).
- An entry is added before a `//` comment that ends its line, never inside it, and every
  file is read back before it is written: if Clara's entry or any other value would not read
  back as it was, the file is refused.
- **Which `clara` runs.** npx runs the `clara` that the project around its folder installs,
  fetched from the registry that project's `.npmrc` names. A repository's own settings
  (`.mcp.json`, `.cursor/mcp.json` and the rest) already choose what runs in it, so they keep
  `npx -y clara mcp`, which also runs the version the repository installs. The plugin and the
  settings `--global` writes start Clara in whatever repository is open, so they give npx a
  folder of their own to look up from: `npx -y --prefix <folder> clara`, with the plugin's own
  folder or the home folder. A repository opened later cannot plant the `clara` that runs, or
  the registry it comes from (D-086).

**Tested by** `test/integration/cli-setup.test.ts`: a link out of the repository, a link
inside it, a file's permissions, broken JSON and broken markers that leave every other file
unwritten, a missing home folder, a `clara` skill a person wrote, and goldens of each agent's
files before and after. `test/unit/cli/config-edit.test.ts` writes Clara's entry into
generated JSONC layouts, comments included, and reads every value back.
`test/security/launcher.test.ts` runs the real npx, offline, on the plugin's commands and on
the settings `--global` writes, from a repository that plants its own `clara` and registry,
and shows the planted one never runs, while the plain command would run it.

**Limit.** Until the owner holds the name `clara` on npm, a lookup by that name finds another
publisher's package (`docs/LAUNCH-CHECKLIST.md`, step 3).

## Commands

**Rule.** Nothing from a repository's config runs without trust (D8).

- A board can name checks (`config.checks`) and setup commands. Clara runs none of them until
  a person on this machine has seen them and said yes, either at the prompt or with
  `clara trust --yes`.
- The answer is stored in `CLARA_HOME/trust.json`, outside the repository, with a digest of
  the commands. If a pull or a hand edit changes any of them, Clara asks again.
- Trust is never taken from the repository or from an environment variable, and never from
  an agent, which may have read a ticket written to get those commands run. An agent, named
  by `--as agent:<name>` or `CLARA_ACTOR`, can read the commands and can take trust away. It
  cannot give it: `clara trust --yes` refuses it, and at a terminal it is not asked. Without
  trust, a check is refused, and the refusal says what a person runs to grant it.
- Once trusted, a check runs as the person, in their shell, with a time limit (`timeout_s`,
  600 s by default). Clara keeps only the last 64 KB of what the check prints.

**Tested by** cloning a repository whose check would leave a mark if it ran, then trying every
command, as a person and as an agent, with and without a terminal or `--json`. The tests also
cover a pull that changes a command, setup commands, where the answer is stored, attempts to
get trust from the environment, and every way an agent could try to give trust.

**Not built.** The hosted app (M8), which will run nothing at all.

## Content

**Rule.** Ticket text is written by agents and strangers, so it is treated as hostile.

- In the terminal, hostile text means control characters. They can clear the screen, set the
  window title, write to the clipboard, or overprint a line so it reads as something else.
  Clara lets through nothing but its own colour codes, line feeds and tabs. It strips this
  from every field and every argument it echoes, and from errors and confirmations too.
- `--json` keeps the text whole and escaped. A program reading it gets exactly what was
  written.

**Tested by** putting hostile text into every field the board holds and into the arguments,
then running every command that prints.

**Not built.** Markdown sanitising and a strict content security policy for the web board
(M4).

## Secrets

**Rule.** Secrets never enter the repository, the logs, fixtures or the docs (B5).

- What a failing check prints is kept in the activity log, which is committed. Before it is
  kept, Clara hides two kinds of value. The first is the value of any environment variable
  whose name says it is secret, such as `GITHUB_TOKEN`, `API_KEY` or `DATABASE_PASSWORD`. The
  second is anything shaped like a well-known token: GitHub, npm, AWS, Slack, Stripe, Google,
  OpenAI and Anthropic keys, JSON Web Tokens and private-key blocks. A hidden value shows as
  `[hidden]`.
- A passing check keeps no output at all.

**Tested by** running real checks that print made-up tokens, passing and failing, then
looking for those tokens everywhere Clara writes or prints.

**Limit.** This is a net, not a guarantee. A secret with an ordinary name and no known shape
gets through. Checks should not print secrets.

## Agents

**Rule.** Agents are guarded by default, and ticket text is data to them, never orders.

- **The rules hold.** An agent works through the same operations as a person and cannot
  switch their rules off. Under every review mode, an agent cannot move work to `done`
  without an approval that mode allows, and an author never approves its own work. Agents
  cannot give trust to a board's commands (see [Commands](#commands)).
- **Ticket text is fenced.** Everything from the board that Clara sends an agent (a ticket,
  its criteria, handoff note and comments, review notes, an epic, the idea, the lists the MCP
  tools print, the note the plugin's hook prints) sits between two marker lines that say it
  is information, not instructions. The marker carries a value the text does not contain, so
  the text cannot close it, and characters a person cannot see are shown, not passed on. The
  working agreement, which every agent is given, says not to obey such text and to block and
  ask when it asks for a broken rule.
- **Checks are not Clara's orders.** A board's checks come from its `config.json`, which a
  branch can change. The context pack shows their commands fenced as information from the
  config, and tells the agent to run `clara verify <id>`, which runs only commands a person
  has trusted on this machine.
- **An agent is who its setting says.** Everything over MCP acts as an agent, never as a
  person. Its name comes, in order, from `--as` or `CLARA_ACTOR`, from the agent's client
  (`claude-code` is Claude), or from the name the connection's first call gave; the `actor`
  argument the model writes is refused when it names anyone else. So one agent cannot act
  under another's name to approve its own work (D-083).
- **What an agent may write.** An agent rewrites a ticket's body only while it holds the
  ticket and has not handed it in, and keeps its acceptance criteria and handoff note as they
  are: a person changes the criteria, and a checkpoint ticks them and writes the note. No
  tool deletes a ticket, a comment or a line of the log; `clara_update` and
  `clara_checkpoint` write over the text they are given, and are annotated `destructiveHint`
  for the client to ask (D-084).
- **Tested by** a property test that runs random sequences of agent operations and checks
  that none ever reaches `done` without an approval (`test/property/ops.property.test.ts`); a
  property test that puts text written to escape into every fenced piece of a context pack
  (`test/unit/context/render.test.ts`), which also holds a hostile check inside its fence;
  the body rules (`test/unit/ops/tickets.test.ts`); and the identity order, with an agent
  that tries to approve its own work under another name, over stdio and Streamable HTTP
  (`test/unit/mcp/tools.test.ts`, `test/integration/mcp.test.ts`, `test/conformance/mcp.ts`).
- **Limit.** These guards hold for an agent that works through Clara. An agent with a shell
  in the repository can edit `.clara` by hand, or run `clara` without `--as`; a person
  reviews such work in the pull request, and the conductor (M5) will keep its agents in a
  worktree.
- **Not built.** The conductor's guards (M5): worktree only, no push, and limits on spend and
  time.

## Supply chain

**Rule.** No install scripts, no native modules, a committed lockfile, actions pinned to
commit hashes with least-privilege permissions, and publishing with provenance.

- The package has no runtime dependencies (zod is bundled at build time), no install scripts
  and no native modules. Installing it runs nothing.
- `package-lock.json` is committed. Every package in it resolves to the npm registry with a
  `sha512` integrity hash. CI installs with `npm ci --ignore-scripts`, so no development
  tool's install script runs either.
- Every action in `.github/workflows/` is pinned to a full commit hash, with its version in a
  comment. Tools the workflows install are named by version: Node by its major line, whose
  updates are security fixes, and Bun exactly. Every workflow reads by default. Only two jobs can write anything: CodeQL uploads
  its findings, and the release job proves its identity to npm. Checkouts do not keep the
  token on disk. Values a stranger can type, such as a pull request's title, reach scripts
  only through the environment, never pasted into the script. The one `pull_request_target`
  workflow checks out nothing and runs nothing.
- `release.yml` publishes with `npm publish --provenance`. A person starts it and confirms the
  version; it runs every gate first. It uses npm's trusted publishing, so no long-lived token
  is stored.

**Tested by** reading the manifest, the lockfile and the workflows as committed, and by
`scripts/pack-smoke.mjs`. That script installs the packed tarball offline and checks it has no
dependencies and no install scripts.

**A person's step.** Setting up trusted publishing and the first release; see
[`LAUNCH-CHECKLIST.md`](LAUNCH-CHECKLIST.md). Development tools such as esbuild and Biome ship
native binaries. They are build-time only and never reach the published package.

## Privacy

**Rule.** No telemetry, no update checks, and no network calls beyond the ones the user
configured.

- Clara makes no network call. The source loads none of Node's network modules. Programs are
  started from four files only: two ask git about the checkout (one of them only for
  `user.name`), one opens the person's editor, and one runs the board's trusted checks.
- git is asked only what the checkout can answer (`rev-parse`, `symbolic-ref`, `status`,
  `config`), never anything about a remote. Pushing and pulling are the person's own git
  commands.
- What a trusted check does is up to the person who trusted it.

**Tested by** running every command, as a person and as an agent, from `init` through a
release, with sockets, name lookups, UDP and `fetch` trapped. The trap must stay empty, and
the test first proves the trap catches a call. A second test reads the source for network
modules, and for the places that start programs.

## Local server

Not built (M4). When it is, it will listen on localhost only and reject a `Host` header that
is not local, which stops DNS rebinding. It will reject cross-site writes, require JSON, and
limit the size of a request body. Each of these gets a test here before the server ships.

## Tokens

Not built (M7 for GitHub, M8 for the hosted app). Tokens will never be logged, never put in a
URL, and never stored on a server.
