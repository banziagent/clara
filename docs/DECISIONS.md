# Decisions

Every place where the brief (`docs/SPEC.md`) was silent, unclear, or contradicted by reality,
and what was chosen instead. Newest entries at the bottom. Format: what, why, what was rejected.

## Departures from the brief

These are the entries that change something the brief states. Everything else below is a
choice the brief left open.

| # | Brief says | Clara does |
|---|---|---|
| D-001 | First free name in the order given: `clara-project-management` | `clara`, by the owner's instruction during the build; the name is held by another publisher today |
| D-003 | Runtime dependencies are installed | Runtime libraries are bundled; the package installs with zero dependencies |
| D-004 | CI runs 3 OS x 3 Node on every push | Full matrix once the repo is public; reduced matrix while it is private |
| D-005 | Permission mode `default` | Still the config value, but shown as "Manual"; headless runs deny by default, so the mode and the approval bridge are always passed explicitly |
| D-012 | "An author never approves its own work in any mode" | Binding for agents; a person may approve their own work, recorded as self-approved |
| D-028 | Watch a CI run after every push | CI runs on pull requests and when started by hand at the end of a milestone, by the owner's instruction, to save runner minutes |

---

### D-001. Package name is `clara`, by the owner's decision

**What.** `<package>` is `clara`. It installs two commands, `clara` and `clara-pm`. The name is read from `package.json` in exactly one place; the plugin's MCP config, the workflow templates and every command in the docs are generated from it.
**Why.** The brief's order (B2.5) resolved to `clara-project-management`, because `clara` is taken on npm. During the build the owner wrote: "we will still call in npm as clara". The owner's instruction wins over the brief.
**What is true today (checked 2026-11-16 with `npm view clara`).** The name `clara` is held by another publisher: "Clara.io API wrapper", version 0.4.11, repository `Exocortex/node-clara`, and it also installs a `clara` command. Until that name is transferred, `npx clara` runs **their** package, not this one. Nothing was published.
**Consequence.** Getting the name is the first human step in `docs/LAUNCH-CHECKLIST.md`, and the README must not be made public before it is done. The fallbacks `clara-project-management`, `clara-pm` and `@sherwinvishesh/clara` were all free on the same date; switching is one line in `package.json` followed by `npm run docs:gen`.
**Rejected.** Keeping `clara-project-management` against the owner's instruction.

### D-002. Sources live at the repo root, no `src/`

**What.** `library/`, `cli/`, `mcp/`, `server/`, `web/` sit at the root exactly as in C3. Relative imports carry `.js` extensions. Output goes to `dist/`.
**Why.** C3 is a layout contract. `.js` extensions make the emitted `.d.ts` files resolvable by consumers on any `moduleResolution`.
**Rejected.** `.ts` extensions with `rewriteRelativeImportExtensions` (newer, less proven for declaration output). A `src/` folder (contradicts C3).

### D-003. Runtime libraries are bundled; the published package has zero dependencies

**What.** Zod, the YAML parser, Hono, the MCP SDK and the colour helper are bundled into `dist/` by esbuild. `package.json` has no `dependencies`. Licences of bundled code are written to `dist/THIRD-PARTY-LICENSES.txt` at build time.
**Why.** Demo 1 must start in about ten seconds from `npx` with nothing installed; resolving and downloading a dependency tree is most of that time. It also removes install-time supply-chain surface (D15) and makes the "no install scripts, no native modules" rule true by construction.
**Rejected.** Ordinary `dependencies`: slower first run, and the MCP SDK pulls a large tree. The list of libraries used at runtime is still the short list in C1.

### D-004. CI matrix depends on repository visibility

**What.** `ci.yml` asks the GitHub API whether the repository is private and computes its matrix from the answer. Public: macOS, Linux and Windows across Node 22, 24 and 26, plus Bun on Linux (the brief's matrix). Private: Linux across 22, 24 and 26, plus macOS and Windows on Node 24, plus Bun.
**Why.** The repository is private today. Standard runners are free for public repositories; for private ones GitHub bills per minute (Linux $0.006, Windows $0.010, macOS $0.062 on 2026-11-16, see `VERIFIED.md`), so a macOS minute costs about ten Linux minutes. The full matrix on every push of this build would eat the owner's included allowance, and B5 forbids spending money. When the repository goes public the full matrix runs with no edit.
**Rejected.** Always running the full matrix (burns the allowance). Dropping macOS and Windows while private (loses the cross-platform proof).

### D-005. Claude Code's permission mode is always passed explicitly

**What.** The Claude Code adapter never relies on a default. It always passes `--permission-mode`, and uses the value `default` for "ask a person".
**Why.** The brief calls the mode `default`. That is still the config value, but Claude Code 2.1.326 shows it as "Manual" and `claude --help` lists `manual` (an alias since 2.1.200) instead of `default`. Since 2.1.302 a `claude -p` run with no mode set denies every call that would need approval unless an allow rule, hook or `--permission-prompt-tool` answers it. So "ask a person" only works headless when Clara also passes its approval bridge as `--permission-prompt-tool`. See `VERIFIED.md`, Part 1.

### D-006. No argument-parser or prompt dependency

**What.** Arguments are parsed with `node:util.parseArgs`, driven by each operation's Zod schema. Prompts use `node:readline`.
**Why.** C1 allows "at most one" of each; zero is cheaper for cold start (budget: 100 ms for `--version`) and the registry already knows every flag.
**Rejected.** `commander`, `cac`, `@clack/prompts`.

### D-007. YAML is parsed with `yaml`, written by Clara's own serialiser

**What.** Front matter is read with the `yaml` package (YAML 1.2 core schema). It is written by a small deterministic serialiser in `library/format`, which falls back to `yaml`'s stringifier only for unknown nested values. A fast path parses the exact subset Clara writes and defers to `yaml` for anything else; a differential property test holds the two equal.
**Why.** The on-disk format is a contract checked by golden files, so its bytes must not depend on a library version. The fast path is what makes 10,000 tickets load inside the C2 budget.
**Rejected.** `js-yaml` (YAML 1.1 turns unquoted timestamps into dates). Hand-parsing everything (people write arbitrary YAML).

### D-008. Comments and the timeline live in the activity log, not in the ticket file

**What.** A comment is an event (`kind: "commented"`). A ticket's timeline is the log filtered by ticket. The ticket file holds fields, description, acceptance criteria and the handoff note.
**Why.** The log is append-only and merges by union, so two people commenting on the same ticket on different branches never conflict. Comment threads in the ticket file would.

### D-009. Every event on a ticket bumps its `updated` field

**What.** Any operation that emits an event for a ticket also sets `updated`. A stale holder is therefore "agent-held and `updated` older than `stale_after_minutes`", with no log scan.
**Why.** Keeps `is:stale`, `updated<7d` and rule 9 cheap and consistent, and makes "files changed" equal to "events emitted", which the engine asserts.

### D-010. Undo appends a compensating event

**What.** Undo restores the files an operation changed and appends one `undone` event naming the events it cancels. Readers that compute state or metrics use `effectiveEvents()`, which drops cancelled events. The timeline shows them struck through.
**Why.** C4.5 says every state change appends exactly one event, and the log is append-only and shared. Truncating it would break both.
**Rejected.** Deleting log lines.

### D-011. Ticket numbers come from the highest number ever seen

**What.** The next id is one more than the largest number among files in `tickets/`, files in `archive/`, and `created` events in the log.
**Why.** Ids must never be reused, including after an undone create. A counter in `config.json` would conflict on every branch that adds a ticket.

### D-012. A person may approve their own work; an agent never may

**What.** In every review mode an agent that authored a ticket cannot approve it. A person who authored a ticket can, and the event records `self: true`.
**Why.** Rule 1 says people may make any move, and the first user is a solo builder who would otherwise be unable to finish their own ticket. The property test in E1 ("no sequence of agent operations ever produces done without an allowed approval") is about agents and holds.
**Rejected.** Refusing self-approval for people (dead end for a team of one).

### D-013. Check results are recorded as `verified` events

**What.** `clara verify` appends a `verified` event carrying the commit and each check's name, result and duration. Output tails stay in `.clara/.local`. `complete` passes rule 6 when the newest `verified` event for the ticket passed and names the branch's current commit.
**Why.** The result must travel with the repo so hosted mode, the Actions runtime and reviewers on other machines all see the same "verified" stamp.

### D-014. Automation acts as `system`

**What.** A third actor kind, `system`, is used for derived changes: an epic closing when its children close, approval in `gates` mode, doctor fixes, routines. It is neither a person nor an agent.
**Why.** Crediting these to whoever triggered them would make it look as if an agent approved its own work.

### D-015. Epics: only "done" and "reopened" are derived

**What.** An epic moves to `done` when all its tickets are done and back to `in_progress` when one reopens. Other epic statuses are set by people. The switch is `automations.epic_auto_done` (default on).
**Why.** That is exactly rule 10. Deriving every status would overwrite moves people make.

### D-016. Storage commits can append, and can be conditional per file

**What.** A change is a write, a delete, or an append. A write may carry the tag the file had when it was read; the commit fails with a conflict if the file changed since. The disk adapter also writes a small journal before applying a multi-file commit and rolls it forward after a crash.
**Why.** Append keeps the monthly log cheap. The tag catches the case the version counter cannot: a person saving a ticket in their editor at the moment an agent claims it. The journal is what makes "one atomic commit" true on disk.

### D-017. Bun is verified in CI only

**What.** Local evidence covers Node. In CI, on Linux, Bun runs the built CLI through `scripts/bun-smoke.mjs`: a short list of real commands whose output and exit codes are checked. It does not run the Vitest suite; that runs under Node.
**Why.** Bun is not installed and B5 forbids global installs.

### D-018. The public API exposes no third-party types

**What.** The types Clara exports (`Ticket`, `Sprint`, `Config`, `Event` and so on) are hand-written TypeScript interfaces in files that import nothing. The zod schemas that validate them live in separate files and are checked at compile time to describe exactly the same shape. A test reads the emitted `.d.ts` files reachable from the entry point and fails if any of them imports a package.
**Why.** D-003 bundles every runtime library, so the published package has no `dependencies`. If the public types were `z.infer<...>`, the declaration files would import `zod` and break for anyone who does not happen to have it installed. Hand-written interfaces are also the honest semver contract: a zod upgrade cannot silently change them.
**Rejected.** Shipping zod as a dependency (one more thing to install and audit, and its types become part of Clara's API). Bundling declarations with a third tool (another moving part).

### D-019. The server is a web-standard request handler

**What.** `createServer()` returns `{ fetch(request: Request): Promise<Response> }`. The local command wraps it in Node's HTTP server; Vercel and a host app call it directly.
**Why.** This is the embedding contract for Genesis (C4.10): any framework can mount a fetch handler under a base path without sharing Clara's router types. It also makes every endpoint testable in-process with no socket.
**Rejected.** Exporting a Hono app (ties hosts to Clara's Hono version and leaks its types).

### D-020. Terminal colour is forty lines of Clara's own code

**What.** `cli/colour.ts` writes ANSI codes itself and honours `NO_COLOR`, `FORCE_COLOR` and whether output is a terminal.
**Why.** The usual small library is CommonJS, which costs a wrapper in an ESM bundle and time on every start. The CLI's cold-start budget is 100 ms.

### D-021. `yaml` is bundled from its browser build

**What.** The bundler resolves `yaml` to `yaml/browser/index.js`.
**Why.** That build is plain ES modules with no Node built-ins. The default Node entry is CommonJS and touches `process` and `Buffer`, which would break the rule that portable modules run in a browser and would add a CommonJS wrapper to every command that parses a file.

### D-022. MCP uses the split v2 SDK

**What.** The server is built on `@modelcontextprotocol/server`; conformance tests use `@modelcontextprotocol/client`. Both are development dependencies and the server is bundled.
**Why.** On 2026-11-16 `@modelcontextprotocol/sdk` is the legacy line. The brief said to use the current official SDK and to check which one that is.

### D-023. TypeScript 7

**What.** The compiler is TypeScript 7.0.2, the current stable release.
**Why.** It is the native compiler and type-checks this project in well under a second. If a tool in the chain turns out not to support it, the fallback is 6.0.3, the last 6.x.

### D-024. The web build configures JSX directly

**What.** Vite compiles JSX for Preact through its built-in transformer options. `@preact/preset-vite` is not used.
**Why.** The preset pulls in Babel as a peer. Clara needs neither its prefresh integration nor its devtools bridge to ship, and fewer build dependencies means fewer supply-chain surfaces.

### D-025. CLI tests run in-process, with a small set of real spawns

**What.** The CLI is a function, `run(argv, io)`, that returns an exit code. Most tests call it directly with captured output. A smaller set spawns the built `dist/cli.js` as real processes: exit codes, the claim race, cold start and the packaged tarball.
**Why.** In-process tests are fast and count toward coverage. Real spawns prove the binary, the bundle and the cross-process lock. Both are needed; neither alone is enough.

### D-026. Playwright keeps its browsers inside the project

**What.** `PLAYWRIGHT_BROWSERS_PATH` points at a git-ignored folder in the repo.
**Why.** B5 says to edit nothing outside this folder. The default location is a cache under the user's home directory.

### D-027. CodeQL and dependency review run only on a public repository

**What.** Both workflows check visibility first and skip their work while the repository is private.
**Why.** Code scanning uploads and the dependency graph need GitHub Advanced Security on private repositories; without it the jobs fail. The brief requires any workflow whose setting is absent to skip cleanly. Both start working the moment the repository is made public.

### D-028. CI runs on pull requests and by hand, not on every push

**What.** `ci.yml` and `codeql.yml` have no `push` trigger. CI runs on every pull request, and on `main` when someone starts it: `gh workflow run ci.yml --ref main`. During the build it is started at the end of each milestone, after `npm run ci` has passed locally.
**Why.** The owner's instruction during the build: "pause the ci/cd as we have limited resources ... when done with feature, then run the cicd, dont waste cicd for all the pushes". The brief (B6) says to watch a CI run after each push; the owner's instruction wins. `main` is still kept green: the same gates run locally before every push, and the hosted run at the end of a milestone proves the other systems.
**Consequence.** A push to `main` that breaks only Windows or only Bun is not caught until the next hosted run. `docs/LAUNCH-CHECKLIST.md` says how to turn push runs back on once the repository is public and standard runners are free.
**Rejected.** `[skip ci]` in every commit message (noise in the history, easy to forget). Keeping the trigger and skipping every job (the runs still pile up in the Actions tab).


### D-029. Disk storage commits through a lock file and a journal

**What.** `diskStorage(dir)` keeps its own files in `.clara/.local/storage/`, which no storage path can reach. A commit takes `lock` (created exclusively), checks `expectedVersion` and every `ifTag`, writes `journal.json` with the full change list, applies it, writes `version` and removes the journal. Writes go to a temporary file and are renamed into place. An append records the file's size beforehand and truncates back to it before writing, so applying the journal twice adds the text once. Whoever takes the lock next finishes a journal left by a process that died. A lock is taken over when its process is gone on this host, or when it is older than `staleLockMs` (30 s), because process ids are reused after a restart. A `lock.steal` marker makes sure two processes never both remove the same lock.
**Why.** The brief asks for a claim race between real processes in which exactly one wins (M1), and for a commit that is whole or absent. Git is not involved at this layer; the folder is the board.
**Consequences, accepted.** (1) A single commit that holds the lock longer than 30 s, on a very slow disk, can be taken over while it runs; a normal commit takes milliseconds, and the second writer still sees a consistent board because the journal is replayed first. (2) A `STORAGE_ERROR` after the journal is written means the commit may still complete when the next process takes the lock. Callers re-read, never retry blindly; the operations engine only retries on `CONFLICT`, and always from a fresh read. (3) The lock is not fair. A process can reach `LOCKED` after 10 s under continuous writes from others. (4) The tag of a file is its size, its modification and change times in nanoseconds, and its inode, so an outside edit that keeps the size within one clock tick is not seen as a change. (The change time was added with D-042.)
**Rejected.** `proper-lockfile` and similar packages (a runtime dependency, and none handles the journal). A lock directory (`mkdir`) instead of an exclusive file (the same guarantee with no room for an owner record). Refreshing the lock while a commit runs (commits are synchronous once the lock is held, so nothing could refresh it).

### D-030. Doctor repairs by adding events, never by editing old ones

**What.** `doctor.fix` leaves every recorded event as it is. It settles a problem by adding events: `renumbered` when it moves a ticket to a new number, and `repaired` when it records what the files say. The data each carries is listed in `docs/FORMAT.md`. The one file it rewrites is a log file with conflict markers in it, and then it keeps every line from both sides.
**Why.** The log is history that other clones share. Rewriting old events would make the next merge conflict again, and would hide what happened from anyone reading it later. C4 rule 5 asks that replay of the log equal the files; adding a later event keeps that true without touching the past.
**Rejected.** Changing the ticket id inside old events (rewrites shared history). Deleting the events of a lost ticket (the number would then look free and be used a third time).

### D-031. Of two tickets with one number, the one made first keeps it

**What.** When two branches both made `GEN-7`, the ticket created first (by time, then by event id) keeps `GEN-7`, and the other gets the next number nobody has used. A ticket taken from a known side of a conflicted file has its references moved to that side's new numbers. Any other ticket that points at a moved number gets a warning, because doctor cannot know which branch it meant. Two edits of the same ticket are merged by taking the newer side's fields, then the log's status, holder, sprint and estimate; what the older side had and the result does not is listed as `dropped` in the `repaired` event.
**Why.** The first-made ticket has had its number longest, so it is the one most likely to be in commit messages and branch names already. Doctor runs unattended, from agents and CI, so it cannot stop and ask.
**Limits, accepted.** Without the merge base, a field changed only on the older side cannot be told apart from one left as it was; it is listed as dropped, and git history holds both versions.
**Rejected.** Asking a person each time (doctor has to work without one). Suffixed numbers such as `GEN-7b` (they break the id format every tool reads).

### D-032. Conflict markers in a ticket's description count, except in a code block

**What.** A ticket file with `<<<<<<<`, `=======` and `>>>>>>>` lines is a conflict, wherever they are, unless they sit inside a fenced code block.
**Why.** Git leaves the markers in the description as readily as in the front matter, and a description that still has them is not finished. A ticket about merges may quote markers, and a code block is where it would.

### D-033. An operation's events sort after the log it read

**What.** An event id can be made after a given id. A transaction that read the log makes its events after the newest one there. Each event keeps its own timestamp; only its place in the order moves.
**Why.** Machines' clocks disagree. When another machine's clock ran ahead, its events sort after anything made here, even ones made later. Replay follows that order, so a doctor repair or an undo could be overruled by events that happened before it. Found by a test that merged a branch whose clock was an hour ahead.
**Consequence.** An event's id can carry a later time than its `ts`. Readers order by id and show `ts`.
**Rejected.** Moving `ts` forward too (it would misstate when the change was made). Refusing events stamped in the future (whose clock is right is not this machine's to judge).

### D-034. A transaction sees the files an operation writes as they are

**What.** When an operation writes a ticket file directly, as undo does, the transaction reads that file back for the rest of the operation, and the derived changes (epics following their tickets, approvals by gates) look at it too.
**Why.** Undo put files back without the transaction knowing, so an undo that finished an epic's last ticket left the epic open. Found by the property that doctor finds nothing after any run of operations.

### D-035. The disk watcher also checks the version file every second

**What.** While a system watcher runs, the disk storage also looks at the version file's modification time once a second, and reports a change the watcher missed.
**Why.** A watcher can miss a change. On macOS a commit made in the moment a watcher is starting is never reported. One `lstat` a second per open board costs nothing that matters.


### D-036. The format as built differs from D1 in these ways, and FORMAT.md describes what is built

**What.** `docs/FORMAT.md` describes the files the code reads and writes, and a test holds it to the code: every event kind and every key must be named there. Where the build differs from the brief's D1:
- There is no `idea.md`, and no `docs/`, `playbooks/`, `templates/`, `prompts/` or `attachments/` folder yet. They arrive with the features that use them (planning, agents, attachments), each with its migration step if it changes a file that exists.
- `.cache/` is ignored by git but nothing writes it yet. `.local/` holds the disk storage's lock and journal and the undo records.
- The config adds `automations` and `routines`. Settings for features not built yet (`conductor`, `routing`, `git`, `notify`, `routines`) are checked and kept, and nothing reads them.
- Ticket numbers come from conditional commits that retry (five times, then `CONFLICT`), not from a lock held while choosing (D-029).
- The log has four kinds D1 does not list: `renumbered`, `repaired`, `migrated` and `undone`. Kinds for features not built yet are known, so a newer Clara's log reads cleanly, and nothing writes them.
- Ranks are base-36 strings that sort as text (D1 leaves the format open).
- A ticket whose key is another project's is left off the board and reported, rather than loaded.
**Why.** The format is the product's contract with every tool and person that reads the files. A page that describes the brief instead of the code would mislead exactly the people who rely on it.
**Rejected.** Writing the empty folders now so the tree matches D1 (empty folders do not survive git, and folders with nothing in them promise features that do not exist).

### D-037. Timing budgets hold on macOS and Linux; on Windows, `clara list` on 1,000 tickets is reported until measured there

**What.** `npm run budgets` fails when a budget is broken, on every system. One measurement is the exception: `clara list` on a board of 1,000 tickets is printed on Windows with its limit, but does not fail the run there.
**Why.** That measurement is mostly the operating system opening a thousand files. Windows sends every open through the virus scanner, many times slower than macOS or Linux, and no Windows machine has run it yet, so any limit set now would be a guess. The hosted CI runs Windows; its first run gives the number, and this decision is then replaced by a Windows limit set from it.
**Rejected.** Scaling every limit by how fast the machine starts Node (start-up time says little about file opens). Leaving it enforced on Windows (a red CI run for a number nobody has seen).

### D-038. How `clara list` on 1,000 tickets fits in 200 ms

**What.** A new process listing a board of 1,000 tickets took about 230 ms when first measured. Five changes brought it under 200 ms on the reference machine (docs/BENCHMARKS.md):
- Only Zod's English messages are bundled. Zod exports all of its translations, and esbuild cannot drop a namespace export, so they were 374 KB of the 900 KB every command loads. A build plugin gives that namespace English only; nothing in Clara reads it.
- A timestamp already written the one way Clara writes it is kept as it is, instead of going through `Date.parse` and back.
- Disk storage reads a file to the size it has just checked, instead of letting `readFileSync` check it again, and remembers which folders it found to be real for the rest of the current turn of the event loop, instead of looking at the same two folders for every ticket.
- The CLI asks git for the user's name while the board loads, instead of before.
- Text width counts printable ASCII by its length.
**Rejected.** Node's compile cache (`module.enableCompileCache`), which saves about 20 ms, because it writes to a cache folder on the user's machine on every first run, and Clara writes nothing outside the repository and `CLARA_HOME`. Reading files in parallel with asynchronous calls, measured slower in a fresh process (37 ms against 27 ms for 1,000 files). Opening files with `O_NOFOLLOW` to skip one look per file, which Windows does not have, so the code would split by system for a few milliseconds.

### D-039. A date or time that does not exist is an error

**What.** A timestamp or date with a day its month does not have (`2026-02-30`, `2026-02-29`), an hour of 24, a minute or second of 60, or an offset past `+23:59` is refused when a file is read, as `2026-13-01` already was. Before, `Date.parse` read `2026-02-30` as March 2 and `24:00` as the next day. A year from 0000 to 0099 is accepted in a date, as it already was in a timestamp.
**Why.** A date that does not exist is a mistake, usually a hand edit. Reading it as another day without a word hides the mistake and moves the ticket's history. `clara doctor` reports the file, and the person who wrote it can say which day was meant.

### D-040. What the board holds is shown on a terminal, never obeyed

**What.** Everything the CLI prints for people passes through one filter before it is written. Clara's own colour codes, line feeds and tabs pass, and so does the same code written in a file (bold, dim, six colours and their resets cannot move the cursor or hide text, and telling them apart from Clara's own would mean filtering field by field); every other control character is shown in caret notation, as `cat -v` shows it (`ESC` as `^[`, a carriage return as `^M`, C1 controls as `<U+009B>`). JSON output escapes DEL and the C1 controls as `\u` escapes, which `JSON.stringify` leaves raw; the value is unchanged. The commands `clara trust` and `clara verify` ask about are printed whole, never cut to the terminal's width, one line of a command per line, with every control character shown, colour codes included, and the marks that reorder text right to left.
**Why.** Titles, descriptions, comments and commands come from files anyone who can push to the repository wrote, and from agents. Printed raw, an escape sequence can clear the screen, rewrite lines already printed, set the window title or write to the clipboard, and a carriage return prints over the start of its own line. The trust prompt is the one place a person decides whether something from the repository runs (D8): before this, a long command was cut to fit the terminal, so `npm test && curl … | sh` could show as `npm test && cu…`, and an escape code could make the end of a command invisible.
**Rejected.** Refusing control characters when files are read (a description is free text, other tools write these files, and a board must open whatever is in it). Filtering each field where it is printed (one missed field is a hole; one filter at the point of writing has none). Showing the trust prompt's commands as JSON strings (correct, but people read shell commands better as written).

### D-041. The CLI reference is generated, and the docs gate keeps it current

**What.** `docs/CLI.md` is written by `npm run docs` from the command table, the operations' input schemas and the error codes: the same sources as `clara help`, through `cli/reference.ts`. The docs gate runs `node scripts/docs.mjs --check` and fails when the committed file differs. The script loads the TypeScript sources with tsx, which is already a dev dependency. An error code is added to `ERROR_CODES` with the code that raises it, never before, and a test checks that every listed code is raised somewhere.
**Why.** The brief asks for a CLI reference generated from the registry, and a hand-written one drifts on the first new flag. Generating from the sources help uses means the reference and `clara help` cannot disagree. Unit tests hold the generator to every command, flag, alias, example and error code, and check that every link resolves to a heading.
**Rejected.** A `clara help --markdown` command (it would ship the generator in the bundle every user downloads, for a file only this repository needs). Generating from the built bundle (it exports no help functions, and exporting them would widen the published API). Leaving reserved codes in the table with a note (a reader of the reference cannot tell a reserved code from a real one at a glance; the tests can).


### D-042. The CLI remembers the parsed board between commands

**What.** Each command used to read and parse every file of the board, so `clara list` on 1,000 tickets sat at its 200 ms limit and went over it on a clean checkout (200.9 ms). Now the CLI keeps what it parsed in one file per board under `CLARA_HOME/cache/` (folder mode 700, file mode 600), named by a hash of the board's real path. A file is reused only while its disk tag is the one it was parsed at: size, modification time and change time to the nanosecond, and inode, the four that Git's index trusts. The change time is new in the tag (D-029's consequence (4) is updated): a program can set a file's modification time back, but not its change time. The cache is stamped with a digest of the library's sources and the lockfile, made at build time, so a cache written by one version of Clara is never read by another; run from the sources there is no digest, and each process counts as its own build. A file whose change time is within 5 s of the command's start, by the machine's clock, is not kept: on a file system with a coarse clock, a second edit of the same size in the same tick would keep the tag (Git calls such a file "racily clean"). The cache is written only when it would spare the next command some reading, through a temporary file renamed into place. A cache that cannot be read, is cut short, or was written by another build or for another path is treated as empty; one that cannot be written is left alone. Deleting it is always safe. The steady-state `clara list` is 141 ms and is the enforced budget; the first command on a board, which parses everything and writes the cache, is 200 to 225 ms and is reported but not enforced (docs/BENCHMARKS.md).
**Why.** Parsing a thousand files with schema checks is most of what a command does past Node's start-up, and almost none of those files changed since the last command. Keeping the parsed board is the fix that scales with the board, where the alternatives each shave milliseconds. The cache is per person and outside the repository, so nothing a clone, a pull or a pull request brings can stand in for what the board's files say: every file is still looked at on every command, and a changed tag means the file is read again. The data in it is trusted to be Clara's own (it is restored without the schema checks, which is what makes it fast), so it lives where only this person can write.
**Consequences, accepted.** (1) The first command after a board is cloned, or after Clara is updated, pays about 20 ms more than before to write the cache. The budget's wording is "`clara list` on 1,000 tickets", and the number a person sees on the second and every later command is the one enforced; the first-run number is printed beside it so nobody mistakes which is which. (2) A board whose files all changed in the last 5 s (just cloned, just checked out) is read in full until they settle. (3) A board that is deleted leaves its cache file behind, a few hundred KB for a thousand tickets, until `CLARA_HOME/cache` is cleared. (4) The cache holds a copy of the board's text in the user's home folder, readable by that user only.
**Rejected.** Node's compile cache (12 ms here, rejected again for the reason in D-038). A cache inside `.clara` (a clone or a pull request could ship a cache that disagrees with the files, and `.clara` is the repository's, not the person's). Trimming syscalls instead: opening files with `O_NOFOLLOW` to drop the second look per file, or reading tags lazily, about 12 ms each and both split by operating system. Raising the limit (the brief sets it; a budget moved when it is hit is not a budget). Checking the cache's records against the schemas when it is read (it costs most of what the cache saves, and guards only against a person editing their own cache file).

### D-043. Clara's remaining work lives on Clara's own board, reviewed by gates until launch

**What.** From M2 on, the work left to do is tickets in this repository's `.clara`: an epic per milestone, the current milestone's work split into tickets in `todo`, later milestones as epics in the backlog until they start. The build agent works them as `agent:claude`: claim, commit, `clara verify`, `clara complete`. `review.mode` is `gates`, so a ticket in review is approved once lint, typecheck and the tests pass on the commit it names. `clara init` and every ticket were made as `agent:claude`. The two settings an agent may not change (`review.mode` and `people`) were set under the owner's git identity, by the build agent, on the owner's written instruction in the brief; the log shows those two events under the owner's name, and this entry is the record of who actually typed them. The checks run under a `CLARA_HOME` in the OS temporary folder, never the owner's real one, and trust was granted there.
**Why.** The brief asks for it, and it is the honest test of the product: every rough edge an agent meets working a Clara board, this one meets first. Gates review lets one unattended agent finish a ticket without waiting for a person who is not there, and only after the same checks CI runs have passed.
**For the maintainers.** Switch `review.mode` to `human` after launch (`clara config review.mode human`). Gates review exists for a board with no person watching; once there are people, a person should approve what agents finish.
**Rejected.** Letting the agent set `review.mode` itself (Clara refuses it, rightly: an agent that could lower its own review bar would need no review). Keeping the remaining work in a Markdown list in PROGRESS (it would prove nothing about Clara). Putting every later milestone's tickets on the board now (they would be guesses; each is split when its milestone starts, with what the one before taught).


### D-044. A key in event data means one thing in every kind

**What.** Before this, `from` and `to` could be statuses (`moved`), setting values (`config_changed`) or format versions (`migrated`). `points` was a ticket's estimate on ticket events and a sum on sprint events. `tickets`, `events` and `files` were lists in some kinds and counts in others. `reason` was a person's words on `blocked` and the name of a mechanism (`epic`) on `moved`. `done` was a list of ticket ids on `sprint_closed` and a list of criteria numbers on `checkpointed`. Now each key has one meaning, listed in docs/FORMAT.md under "What each key means". The renamed keys are: `via` (what made Clara change a ticket, `gates` or `epic`), `ticked` and `unticked` (criteria on `checkpointed`), `total_points` (a sum on sprint events), `setting`, `old_value` and `new_value` (`config_changed`), `from_version` and `to_version` (`migrated`), `files` as the list of paths written (`migrated`), `old_id` (`renumbered`), `event_count` (a repaired log), and `tickets` as the list of ids re-ranked (repaired ranks).
**Why.** Replay, the timeline of a ticket and doctor read keys without looking at the kind first, and so will every tool built on the log: the brain in M6, GitHub sync in M7 and anyone's script. A key that is a status in one kind and a version number in another is a bug waiting for its first reader. Doing it before 0.1.0 means no released board has the old shapes. Lines this board's own log already has keep working, because every key replay and `concerns` read kept its meaning; a test replays one history written both ways and gets the same board.
**Rejected.** A schema per kind with a version on each line (the right tool when a format has outside readers to keep, which it does not yet; it would add a check to every line read for a problem that renaming removes). Leaving the old names and documenting the exceptions (the exceptions are what readers get wrong). Rewriting the old lines in this repository's log (the log is append-only and the history it records is true).
