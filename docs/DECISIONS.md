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
**Consequence.** Getting the name is the first human step in `docs/LAUNCH-CHECKLIST.md`, and the README must not be made public before it is done. The fallbacks `clara-project-management`, `clara-pm` and `@sherwinvishesh/clara` were all free on the same date; switching is one line in `package.json` followed by `npm run docs`.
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

**What.** Arguments are read by Clara's own tokenizer in `cli/args.ts`, driven by each operation's input schema. Prompts use `node:readline`.
**Why.** C1 allows "at most one" of each; zero is cheaper for cold start (budget: 100 ms for `--version`) and the registry already knows every flag.
**Changed in M2.** The first plan was `node:util.parseArgs`. It knows two kinds of option, text and switch, and in strict mode it refuses a value that starts with a dash: `--points -1` fails with `ERR_PARSE_ARGS_INVALID_OPTION_VALUE`. The tokenizer knows each flag's kind from the schema (text, number, integer, switch, list, JSON), so it reads `-1` as the value, gives each switch a `--no-` form, takes `none` to clear a field, and answers an unknown flag with the nearest real one. A query may leave tickets out with a leading minus, as docs/QUERY.md describes (`clara list -status:done`). For `list`, `board` and `view save`, a word shaped like a left-out term (a minus followed by a field and an operator, a parenthesis or a double quote) is part of the query unless its letter is one of the command's short flags; a bare `-word` is still a flag, and an unknown one says to put the query after `--` (CLA-32).
**Rejected.** `commander`, `cac`, `@clack/prompts`. Keeping `parseArgs` and asking people to write `--points=-1` (a rule nobody guesses, for the one tool whose users include agents that cannot ask).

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
**Replaced** by D-071, once the hosted CI had measured it.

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


### D-045. `clara verify` and trust were brought forward from M5 to M2

**What.** The brief lists `verify` with the agent commands, built with the conductor in M5 (D8, D9). M2 builds it: `clara verify <id>` runs the board's checks in the checkout at its current commit and records the result as a `verified` event (D-013). `clara trust` and the trust prompt came with it, because checks are commands from the repository's config. The operation that records a result, `verify.record`, is on no door: no command, MCP tool or web route can record a result without the checks running. The conductor in M5 will run checks through the same `runChecks`.
**Why.** M2's proof is Clara's own board worked by `agent:claude` with `review.mode` set to `gates` (D-043), and D3's rule 6 says `complete` needs passing results for the commit when the project has checks. Without `verify` in M2, that board could not have finished a ticket.
**Rejected.** Results recorded by hand (an agent could report checks it never ran). Waiting for M5 (M2's work would have been reviewed by nothing).

### D-046. Trust is kept per repository under `CLARA_HOME`, tied to the exact commands

**What.** The commands that need trust are the board's checks and its `conductor.setup` commands. The answer is kept in `CLARA_HOME/trust.json` (default `~/.clara-pm`), one record per repository, keyed by the real path of its main checkout, with a SHA-256 digest of every command's kind, name and text in a fixed order. When any of them changes, by a pull or by hand, the digest no longer matches and Clara asks again, saying they changed. `clara verify` asks in the terminal; with no terminal, or with `--json`, it refuses with `NOT_TRUSTED` and the hint names `clara trust`. `clara trust` shows the commands whole (D-040) and whether they are trusted; `--yes` trusts them without the prompt, `--revoke` forgets. The file is written to a temporary file and renamed, mode 600 in a folder of mode 700. A file that cannot be read counts as nothing trusted.
**Why.** The brief says it: shown and asked in the terminal, stored under `CLARA_HOME`, never granted by the web UI. A record inside the repository would let a repository trust itself. One digest over the whole list means a new command cannot ride on trust given to the old ones. The real path means a link to the repository is the same repository.
**What it does not do.** An agent that can run commands can run `clara trust --yes` too. Trust protects a person from a repository's commands running unseen; what an agent may run is the job of D8's permission modes.
**Rejected.** Trust per command (a person reads the list, so the answer is about the list). A key from the remote URL (two clones of one remote can be on commits with different commands). `--yes` only on a terminal (a person who has read `clara trust` may script the rest; `--yes` is that person's answer, typed).

### D-047. `clara verify` refuses a checkout with uncommitted changes

**What.** Before running anything, `verify` asks git for tracked files with changes, staged or not, outside `.clara`. If there are any, it refuses with `UNCOMMITTED_CHANGES`, names up to five, and runs nothing. Untracked files do not count, and neither does the board, which the work itself changes. A checkout with no commit is refused with `GIT_ERROR`.
**Why.** The result is recorded against a commit, and `complete` and gates review treat it as a fact about that commit. Checks run on changed files test code that no commit holds; the pass would be attached to a commit that might fail them.
**Rejected.** Running the checks in a clean copy (a second checkout and install for every run; the conductor gets that with its worktrees in M5). Stashing the changes for the run (Clara never changes a person's working files). Recording the run with a "dirty" mark (a pass that `complete` would then have to refuse anyway). Counting untracked files (build output and scratch files a project forgot to ignore would block every run).

### D-048. `clara complete` hands in the commit the checkout is on

**What.** When `--commit` is not given, the CLI passes the commit of the checkout it runs in, the one `clara verify` checks (D-055). The operation itself has no default: code calling `ticket.complete` names the commit, or is refused with `COMPLETE_UNVERIFIED` when the board has checks. The commit must be the one the ticket's latest `verified` event ran on, and that run must have passed every check the board has now.
**Why.** The flow is commit, verify, complete, in one checkout. Typing a hash in that flow only adds a chance to paste the wrong one. The library cannot default it, because it does not know which checkout its caller means: an agent over MCP may work in a worktree the server does not run in.
**Rejected.** Defaulting to the last verified commit (it would always match, so work committed after the checks ran would go to review under the old pass). Requiring `--commit` (see the flow).

### D-049. `clara` on its own is the home screen

**What.** In a board, bare `clara` shows the project and its active sprint, what needs you (blocked tickets, tickets in review, mentions), what is in progress, and up to five ready tickets, then a count of files that cannot be read, if any, and the hint `clara help`. Outside a board it says there is none; on a terminal it offers to set one up (Enter means yes), and without one it names `clara init`. In a git worktree whose main checkout has no board, it names the main checkout instead of offering, since `init` refuses there (D-055). `--json` prints the same as data: the board's key and name, the active sprint or `null`, what needs you, what is in progress, the ready tickets shown and how many are ready, and the files that cannot be read. Outside a board it prints `{"board": null}`. Help is `clara help` or `--help`.
**Why.** The command a person types with nothing in mind should answer "what now", which is what they came for. A wall of help on every bare run teaches nothing after the first time.
**Rejected.** Help on a bare run (the git and npm habit, but those tools have no state to show). The full board (`clara board` shows it; the home screen picks what needs a decision).

### D-050. `clara open` without a terminal prints the path

**What.** On a terminal, `clara open <id>` starts `$VISUAL`, else `$EDITOR`, else `vi` (`notepad` on Windows) on the ticket's file. With no terminal, as in a script, an agent or a pipe, or with `--json`, it starts nothing and prints the file's path (`{"path": …, "opened": false}` in JSON), with exit code 0.
**Why.** An editor needs a terminal. Started without one, it either fails or waits for input nobody can give, which leaves an agent hanging. The path is what a program asking to open a file needs.
**Rejected.** Refusing without a terminal (the path answers the question, so an error would only make the caller ask again). Opening the system's default app (it would start a window on a machine that may have no display).

### D-051. A write that changes nothing says "Nothing to do"

**What.** When a command that writes finds the ticket already as asked (moving it to the status it has, assigning the person who holds it), the operation writes no file and no event, and the CLI prints `Nothing to do: <ticket> is already that way.` with exit code 0. `--json` prints the ticket as usual.
**Why.** Agents retry. A retry of a command that worked must not fail, and must not add a second event that says the same thing happened twice. Saying so in words keeps a person from thinking a change was made.
**Rejected.** An error for a no-op (a retried command would fail after it had worked). Printing the usual success line (it would claim a change that did not happen).

### D-052. `clara search` matches every word on its own

**What.** `clara search sign links` finds tickets whose id, title or description contains each word, anywhere and in any case. It is `clara list` with one `text:` term per word, joined by "and". `--archived` searches the archive too.
**Why.** People search with the words they remember, not the phrase as written: "sign links" should find "Send sign-in links".
**Rejected.** Matching the whole phrase (misses on word order and hyphens; `clara list 'text:"…"'` does that for anyone who wants it). Fuzzy matching with a score (results nobody can predict, and nothing to rank them by yet).

### D-053. Near-miss suggestions, and nothing runs by prefix

**What.** An unknown command, subcommand, flag, flag value, setting, completion shell, saved view, release (in `clara release show`) or ticket id gets `Did you mean …?` naming the closest real one; for a ticket id the candidates are the tickets that lookup would accept, archived ones included where it takes them (CLA-34), and an id with another board's key names the same number on this board. In a query, an unknown field or value gets the same choice as a fix at its column: `Replace "a" with "assignee".` The closest is the smallest edit distance, at most a third of the typed length and never less than one. A name that starts with what was typed counts as half an edit, and so does a name that what was typed starts with, but only when that name has three letters or more, so `lsit` suggests `list`, not the alias `ls`, while `a` still finds `assignee`. A command runs only by its exact name or alias, never by a prefix or a guess.
**Why.** A suggestion costs one retype; a guess that runs the wrong command can change the board. Two-letter aliases begin many misspellings of the names they stand for.
**Rejected.** Running a unique prefix (`clara comp` for `complete`): a later command that shares the prefix would change what old scripts do, without a word.

### D-054. Who is acting: `--as`, then `CLARA_ACTOR`, then git, then the login name

**What.** The actor is `--as` when given, else `CLARA_ACTOR`, else the repository's git `user.name`, else the machine's login name. The last two are made into a board name: lower case, spaces to hyphens, accents dropped, other characters removed, at most 40 characters. An empty `--as` or `CLARA_ACTOR` counts as not given. A value that is given must be a valid actor and may not be `system`; an invalid one is an error, never a reason to fall back. When nothing gives a name, the error says the three ways to give one.
**Why.** The conductor names the agent it starts with `CLARA_ACTOR`, so the agent's commands act as it without passing `--as` on each. `--as` comes first so one command can act as someone else. The git name is the one a person has already given their tools, and the login name lets a fresh machine work. An empty value means a script's variable was not set, which is not a request to act as nobody.
**Not authentication.** Anyone who can run `clara` can pass any name, as anyone who can commit can set any git name. The log records who Clara was told was acting; the repository's history records who pushed. Rules such as "an agent may not approve" (D-012) hold for honest callers and for the agents the conductor runs, not against a person set on lying.
**Rejected.** Asking for a name on first run (it blocks scripts and agents). A Clara-only setting for the name (one more place to keep in step with git). Falling back past an invalid value (a typo would act as someone else).

### D-055. Inside a worktree, the board is the main checkout's and the checks run in the worktree

**What.** Inside a linked git worktree, Clara reads and writes the main checkout's `.clara`, as D13 asks, not the worktree's copy. `clara verify` runs the checks in the worktree it was started in, at that worktree's commit, and `clara complete` hands in that commit (D-048). Trust is keyed by the main checkout, so one answer covers its worktrees. `clara init` in a worktree refuses with `NO_BOARD`, names the main checkout and writes nothing, and bare `clara` there says the same instead of offering a set-up (CLA-33). Made from the worktree, the board would land in the main checkout, on whatever branch that has, while the worktree read "Created".
**Why.** Agents working in parallel worktrees must see each other's claims; a board per worktree would be one board per branch, merged only when the branches are. The code handed in is the worktree's, so that is where its checks run.
**Rejected.** The worktree's own `.clara` (two agents could hold one ticket, each on its branch). Running checks in the main checkout (it is on another commit).

### D-056. How the CLI writes its output

**What.** Data goes to stdout; errors and warnings go to stderr. A failure is `error: <message>`, or `refused: <message>` when a rule of the board said no, and on the next line a hint that names a command to run. The exit code says what kind of failure it was: 1 for something missing or broken, 2 for a malformed command, 3 for a rule of the board saying no (the table is in docs/CLI.md). `--json` prints one JSON value on stdout and nothing else, and a failure as `{"error": {…}}` on stderr with a stable `code`. `-q` prints only what was asked for: the id after `add`, no hints or warnings. Hints are dim, one line, and name a real command (a test holds every hint to the command table, CLA-11). Colour is on for a terminal; `NO_COLOR` turns it off and wins over `FORCE_COLOR`, and `--color` or `--no-color` wins over both. Times are shown in UTC and say so. Text from the board passes the terminal filter (D-040).
**Why.** Scripts and agents read stdout and exit codes, and people read the hints. One stream for data means an error never lands in a pipe's data. Separate exit codes let an agent tell "I typed it wrong" (fix the command) from "the board said no" (choose other work) without reading the message.
**Rejected.** Exit code 1 for every failure (the agent must then read the message). Hints on stdout (they would land in the data of every pipe).

### D-057. `clara init` without a terminal takes what it finds

**What.** On a terminal, `clara init` asks for the project name (the folder's), the ticket prefix (made from the folder's name), and whether to keep the checks it found: the `lint`, `typecheck`, `check` and `test` scripts of `package.json` (run with the package manager its lockfile names, and never npm's placeholder test), `cargo test`, `go vet` and `go test`, `ruff` and `pytest` named in `pyproject.toml`, and a Makefile's `lint` and `test` when nothing else is found. With `--yes`, with `--json`, or with no terminal, it takes those without asking; `--name` and `--key` set them. The person running it is added to `people`; an agent is not. The checks it writes still need trust on each machine before they run (D-046).
**Why.** Agents and scripts set boards up too, and a prompt with no terminal would wait for ever. What init finds is what a person accepts almost every time, and everything it writes can be changed with `clara config`.
**Rejected.** Refusing to run without `--yes` when there is no terminal (a second try for no gain: init refuses when a board exists, so it cannot overwrite one). Trusting the checks it found (the board is committed for everyone, and trust belongs to each machine).

### D-058. A length limit counts characters, and Zod and the JSON Schemas agree on it

**What.** Every length limit on a field Clara stores (a title's 200, a name's 40) counts Unicode code points, not UTF-16 units, so an emoji is one character. The finding: Zod 4's `min` and `max` already count code points (checked on 4.6.7: three emoji pass `max(3)`, and `e` with a combining accent fails `max(1)`), as JSON Schema's `maxLength` does. The patterns agree too: each one that accepts characters beyond ASCII (names, labels, single-line text, links) carries the `u` flag, and the rest (ids, keys, ranks, slugs, event kinds) accept ASCII only, where the flag changes nothing. A property test feeds text with characters outside the Basic Multilingual Plane, at each limit and either side of it, to both the Zod schema and the published JSON Schema, and holds their answers equal (CLA-4). The query language's 2,000-character guard is the exception: it counts UTF-16 units, as its error positions do, because it limits work, not what is stored.
**Why.** A title that fits for Clara and fails in an editor's schema check, or the other way round, is a bug a person cannot see. Counting what a person sees as one character (near enough) is the only rule they can predict.
**Rejected.** Counting grapheme clusters (they depend on the Unicode version of the reader, so two tools could disagree about the same file). Counting UTF-16 units (an emoji title would hit its limit at half the length).

### D-059. What a check prints is kept only when it fails, and with secrets hidden

**What.** `clara verify` records each check's result in the activity log, which is committed and pushed. A passing check's output is not kept (`tail` is empty). A failing check keeps the last 4,000 characters, and before they are kept two nets hide what they can as `[hidden]`: the values, 8 characters or longer, of environment variables whose names say they are secret (a part such as `TOKEN`, `SECRET`, `PASSWORD`, `KEY`, `AUTH`, `PAT` or `DSN`, or `TOKEN`, `SECRET`, `PASSWORD`, `APIKEY` or `CREDENTIAL` anywhere in the name), and the shapes of well-known tokens (GitHub, npm, `sk-` keys, Stripe, AWS key ids, Slack, Google API keys, JWTs, private key blocks, `Bearer` credentials, and a password in a URL). The runner hides both before it cuts the tail, so a cut cannot split a secret; `verify.record` hides the shapes again, whoever calls it. Checks still get the whole environment: a test suite needs `PATH`, and often the tokens it tests with. Found by M2's fresh-eyes review.
**Why.** D15: secrets never enter the repo or a log. A test that fails often prints its environment or its config, and a token in the activity log is in git history for good. A passing check's output says nothing the tick does not.
**Rejected.** Keeping all output (it is the leak). Keeping no output (a person reading a failure on the board, or an agent resuming after one, needs it). Running checks with a cleaned environment (it breaks the test suites that need their tokens, and the output nets catch what they print). Keeping output in `.local` instead (the board and the conductor read the log; two places for one result drift).

### D-060. A flag between the words of a text is refused, not taken

**What.** Where a command's last argument is free text (`<text>`, `<title>`, `<reason>`, `<summary>`, `<answer>`), a flag with words of that text on both sides of it is refused with exit 2: `clara comment 12 Run it with -q to see` says `-q is inside the words of <text>` and asks for quotes or for the flag after the text. The rule covers the command's own flags and the global ones (`--as`, `-C`, `--json`, `-q`, `--color`, `--help`), which the parser takes out first but whose places it keeps. A flag before the text, after it, or after `--` is a flag as before, and quoted text is one word whatever it holds. A query is not text: `clara list status:todo --json type:bug` still reads `--json` as a flag. Found by M2's fresh-eyes review (CLA-38).
**Why.** Unquoted, `clara comment 12 Signed off by --as agent:bot` posted "Signed off by" as agent:bot, and `-C <folder>` inside a comment wrote to another board. The person may have meant the flag or the word; either guess is wrong half the time, and a wrong guess acts as someone else, writes somewhere else, or drops words without a sign. Refusing costs one retype and is never wrong.
**Rejected.** Taking the flag silently (the bug). Reading everything after the first word of the text as text (a flag after the text, `clara comment 12 Looks good --as agent:bot`, is the common way to type it, and would become part of the comment). Refusing only the global flags (`--question` inside a block reason has the same problem).

### D-061. A setting Clara does not know is kept, never written by `clara config`, and named by doctor

**What.** `config.set` refuses a dotted name that is not a setting of this version (`revew.mode`, `review.mod`, `stale_after_minute`, `checks.first`), with exit 2 and the setting most likely meant ("Did you mean review.mode?"), and refuses a JSON value that brings an unknown key in (`clara config review '{"mod":"agent"}'`). `--unset` still removes any key. The known names come from the config schema itself, walked through its objects, lists and named-key records, so a setting added to the schema is known without a second list. `clara doctor` warns once for each unknown key in `config.json`, with the setting meant, and offers no fix. Keys Clara does not know still survive every rewrite (FORMAT.md). Found by M2's fresh-eyes review (CLA-39).
**Why.** The sections of `config.json` are loose so a newer Clara's settings outlive an older Clara's rewrite. That made a typo a silent no-op: `clara config revew.mode gates` said "Set revew.mode to gates.", the board kept reviewing by hand, and doctor said all was well. A setting that does nothing must say so where it is written and where it is checked.
**Rejected.** Strict sections (a newer Clara's settings would be dropped or would break an older one, the problem looseness solves). Letting `config.set` change an unknown key already in the file (a typo written by hand would stay settable; a newer Clara's setting is better changed by the Clara that knows its values). An error from doctor (a newer Clara's setting is not a fault). Removing unknown keys in `doctor --fix` (it cannot tell a typo from a newer setting).

### D-062. An archived ticket counts as a finished dependency only if it was done

**What.** A ticket that depends on an archived one waits for it unless the archived ticket is `done`, the same rule as for a live one: archiving is not finishing. When `clara archive` moves an unfinished ticket, its warning names the live, unfinished tickets that depend on it, in number order, and gives the way on: `WEB-1 was todo, not done, so WEB-2 still waits for it. To go on without it, run `clara unlink WEB-2 depends_on WEB-1`.` (with several, `<id>` in place of the one id). `clara show` lists the archived ticket under what the dependent waits for. The archive's description, the CLI reference and the code comment on `Board.archived` said an archived ticket "still counts as a finished dependency"; they now say what the code does. Found by M2's fresh-eyes review (CLA-40).
**Why.** Work that was dropped, not done, is the common reason to archive an unfinished ticket, and a dependent of dropped work has a question a person must answer: drop it too, do it another way, or go on without it. Letting it through silently would hand an agent work whose groundwork does not exist. Keeping it waiting is safe, but out of sight on the board it is a mystery; naming it at the moment of archiving puts the decision with the person who made the first one.
**Rejected.** Counting every archived ticket as finished (what the docs said; it starts work whose prerequisite never happened). Removing the dependency links when archiving (it destroys a record the person may want after `restore`, and archive must be undoable). Refusing to archive a ticket that others wait for (it makes a person unlink by hand first, for what is usually the right call).

### D-063. Text that starts with a dash is refused with the command that keeps it

**What.** A word that starts with a dash and names no flag of the command is still refused (exit 2), but the refusal now says what to type instead. A word with a space before any `=`, such as `"--help is broken"`, can name no flag, so the message says it is text read as a flag rather than calling it an unknown flag. Where the word would have been part of the command's text (`<title>`, `<text>`, `<reason>` and the like, at or after the text's place), the hint gives the command line as typed with `--` before that word, quoted for a POSIX shell: `clara add -- "--help is broken"`, `clara comment 1 -- "--dry-run does nothing"`. A mistyped flag keeps its "Did you mean" and gains the `--` way as the second choice. Before the text's place, in a command with no text, and in a query (whose words are not text), there is no `--` tip, since `--` there would make the word an id or a query term. Past 100 characters the hint describes the change instead of spelling the command. The CLI reference says that every word after `--` is text. Found by M2's fresh-eyes review (CLA-41).
**Why.** A ticket titled after a flag (`--help is broken`, `-x flag missing`) is ordinary in a tool for developers, and the old error, "Unknown flag --help is broken", named a flag nobody typed and did not say the one thing that works. An example built from the words as they were typed can be copied and run.
**Rejected.** Taking a spaced word as text without asking (a flag typed with a space by mistake would become a title; refusing costs one retype). Treating every unknown flag as text (a mistyped `--prio` would become part of a title). Quoting for Windows `cmd` too (its rules differ by program; the double-quoted form is shown whenever it is safe, and it works there for ordinary text).

### D-064. The CLI says a bad value in its own words: the flag, and the command's help

**What.** When a command's own operation refuses its input, the CLI names what the person typed: `--due: must be a date such as 2026-12-01.` instead of `ticket.create: due: must be a date such as 2026-12-01.`, with `` `clara add --help` says what each takes. `` instead of the general pointer to `clara help`. A positional is named as the help names it (`<title>`), a list's value by its place counted from one (`--labels, value 3`). Only fields the person typed are renamed, and only for the command's own operation; anything else (a field the command filled in, another operation a custom command called, a refusal without issues) is passed on as it was. The error's `details` keep the operation's names (`operation`, `issues[].path`), so `--json` readers get the same machine-readable shape as before. `clara config key` now says the key stays as it is and that `clara config` lists what can change. Found by M2's fresh-eyes review (CLA-42).
**Why.** The person typed `--due`; they never saw `ticket.create` or `due`. An error is read once, at the moment something went wrong, and should need no translation. The command's help is the page that says what `--due` takes.
**Rejected.** Changing the operation's message for every door (MCP and the web send fields by their names, so the field is the right word there). Renaming every issue whose name matches a flag (a field the command filled in itself would be blamed on a flag the person never typed). Dropping the operation's names from `details` (scripts may read them).

### D-065. A renumbered ticket's log keeps the creation it was made with

**What.** When `clara doctor` renumbers one of two tickets that two branches made under one number, its `renumbered` event already names the `created` event it replaces (`data.event`). `clara log <id>` (op `activity.list`) now reads that: the creation belongs to the ticket's new number, not to the number it was made with, and a ticket renumbered again is followed to its last number. The log shows the move as `renumbered from GEN-2`. Before, `clara log 2` showed both creations and `clara log 3` only the renumber. The events themselves are unchanged; only where the log files them. Found by M2's fresh-eyes review (CLA-43).
**Why.** A ticket's history should start with its own creation, under its own title. The link was already recorded at repair time, so following it costs a pass over the log, not a new event kind or a rewrite of history.
**Rejected.** Rewriting the old `created` event to carry the new id (the log is append-only; a rewrite would change shared history on every clone). Moving every event on the shared number between the creation and the repair (the log auto-merges, so which branch did each one cannot be known; they stay with the ticket that kept the number, and the operation's description says so). A new `moved_history` event per old event (noise, for a fact the renumber already records).

### D-066. Number flags take plain digits

**What.** A number flag (`--points`, `--limit`, `--done` and the rest) takes digits, perhaps with a minus and a decimal part: `5`, `0.5`, `-2`, `007`. JavaScript's other forms, which `Number()` used to let through, are refused with exit 2: `0x10`, `0b11`, `1e1`, `+5`, `.5`, `5.`, `1_000`. When such a form is a number that would fit, the hint names it in plain digits (`Write it in plain digits, as 16.`). Spaces around the digits are dropped, as they are around a list's items, and `-0` is read as `0`. The query language already took only plain digits. Found by M2's fresh-eyes review (CLA-44).
**Why.** `--points 0x10` setting 16 points without a word is a surprise, and surprises in estimates spread through velocity and burndown. Nobody writes story points in hex, so a hex value is a typo or a test of the tool, and either way saying so is better than guessing.
**Rejected.** Refusing padded numbers too (`" 5 "` has one meaning, and list items are already trimmed). Accepting exponents for large numbers (no field of Clara's needs them). Changing `clara config set`, whose value is JSON, where `1e1` is a JSON number.

### D-067. Installs run no scripts, tool versions are chosen, and a person starts every release

**What.** Every `npm ci` in the workflows passes `--ignore-scripts`. Two development tools have install scripts: esbuild checks its binary, and fsevents builds on macOS. Neither is needed, because esbuild's platform package carries the binary. Bun in CI is pinned to an exact version (1.4.4), not `latest`; Node is named by its major line. `.github/workflows/release.yml` publishes to npm with `--provenance`. It starts only by `workflow_dispatch`, refuses unless the version typed matches `package.json`, runs every gate first, does a dry run unless told otherwise, and runs in an `npm` environment that can require a second person. It authenticates with npm's trusted publishing (OIDC, `id-token: write`, the only write permission besides CodeQL's). An `NPM_TOKEN` environment secret is read only if present, for the first version, and is written to a temporary `.npmrc` as `${NPM_TOKEN}`, never expanded into a file. `test/security/supply-chain.test.ts` holds every workflow to these rules: actions pinned by commit hash, read-only defaults, an allowlist of write permissions, no `${{ }}` inside scripts, no kept checkout token, `pull_request_target` only where nothing is checked out or run, and no floating tool versions. The test was mutation-checked: 13 weakenings of the workflows and the manifest, and four floating Bun versions, each caught.
**Why.** D15 asks for no install scripts, a committed lockfile, pinned actions with least privilege, and provenance. An install script in a development tool runs with the CI token in reach, so the safest number of them is zero. A version named `latest` changes the build without a commit saying so. Publishing is irreversible (B5), so a person starts it and confirms the version.
**Rejected.** release-please on every push to main, as the brief's E-section describes. It needs `contents: write` and `pull-requests: write` on every push, and the brief puts its human steps in the launch kit. It comes with M11, behind a repository variable as the brief says, and will reuse this workflow's publish job. Publishing with a long-lived token stored as a repository secret (trusted publishing makes it unnecessary after the first version). Pinning Node to a patch version (its patch releases are security fixes, and the matrix tests three majors).

### D-068. Only a person can trust a board's commands

**What.** `clara trust --yes` refuses an agent with `PERSON_ONLY` (exit 3). The agent may be named by `--as agent:<name>` or by `CLARA_ACTOR`. An agent at a terminal is shown the commands but is not asked whether to trust them, and neither `clara verify` nor `clara complete` asks on an agent's behalf. Their refusal tells the agent to ask a person. An agent can still read the commands with `clara trust` and take trust away with `clara trust --revoke`. Found while writing `docs/SECURITY-MODEL.md` (CLA-35): before this, `clara trust --yes --as agent:claude` granted trust.
**Why.** D8 makes trust a person's decision, taken in the terminal. An agent may have read a ticket written to get a cloned repository's commands run. If it can grant trust, it can be told to run anything the repository names. The guard costs nothing for an honest agent: trust is asked for once per repository, and a person is there to give it.
**Rejected.** Refusing `clara trust` for agents altogether (reading the commands is how an agent explains to its person what needs trusting). Refusing `--revoke` (taking trust away is always safe). Trusting the actor name less than the terminal, by asking anyway at a terminal (an agent driving a pseudo-terminal can type y).

### D-069. A list says when it leaves out a ticket it cannot read, and `open` opens it

**What.** Every operation that lists or counts tickets warns when a ticket file cannot be read: `ticket.list` (so `list`, `board`, `search` and `standup`), `ticket.next`, `activity.inbox`, `sprint.list`, `sprint.show`, `sprint.start`, `sprint.close`, `release.list` and `release.ship`. The warning reads `1 ticket file cannot be read, so it is left out. \`clara doctor\` says how to fix it.` and counts the archive's files only where archived tickets are read. A command prints each warning once, however many operations it runs (`clara standup` runs five), and `--quiet` drops it. The home screen keeps its own last line, `N files cannot be read`, instead of the warning. `clara open` on a ticket that cannot be read opens its file anyway, or prints the path without a terminal, with a warning saying why it cannot be read. `show` and every write still refuse it with `PARSE_ERROR`. The YAML parser's reason now ends with a full stop instead of the colon that introduced a code frame Clara leaves out. Found by M2's fresh-eyes review, finding #5 (CLA-45).
**Why.** A list that quietly skips a ticket tells the person the ticket is gone. That is worse than an error: nobody runs `clara doctor` for a problem they cannot see, and an agent asking for the next ticket would never learn one is stuck. Opening the file is how a person fixes it, so refusing to open it sent them looking for the path by hand.
**Rejected.** Showing a placeholder row for the broken ticket (its status, priority and rank are unknown, so any column it landed in would be a guess). Failing the whole list (one bad file, perhaps from a merge, would stop everyone's board). A warning in each operation's JSON output (warnings already go to stderr for every door; the home screen's JSON still carries `problems`).

### D-070. A check is over when its command ends, whatever it left running

**What.** `clara verify` waits for a check's output until the command ends, then up to one more second for the last of it. If something the check started is still running and holding the output open, such as a server put in the background, the runner stops waiting, adds `The check ended, but something it started is still running and holding its output open.` to the result, and the check passes or fails by its own exit code. A check past its `timeout_s` is stopped with everything it started: its process group gets `SIGTERM`, then `SIGKILL` after five seconds; on Windows, which has no process groups, `taskkill /t /f` ends the tree. Found when hosted CI ran on Windows (CLA-46).
**Why.** Node's `close` event waits for every holder of a pipe. On Windows, ending the shell left the program it started holding the output, so a timed-out check kept `clara verify` waiting for good. The same wait caught a check that exits cleanly but leaves a program behind, on every system. A run that never returns is worse than any answer it could give.
**Rejected.** Failing a check that leaves something running (its exit code is what it reports, and the note says what happened). Killing what it left behind (a program in a session of its own is out of reach anyway, and stopping something the person may have meant to start is not Clara's call). Waiting until the timeout (ten minutes by default for a check that finished long before).

### D-071. On Windows, `clara list` on 1,000 tickets is held to 400 ms

**What.** The budget is enforced on every system. Its limit is 200 ms on macOS and Linux, as the brief sets it, and 400 ms on Windows. The Windows limit comes from the first hosted run that measured it: run 44199352044 at `07aac90`, `windows-latest` with Node 24, best of 15 runs, 303.8 ms. The same run measured 124.2 ms on Ubuntu and 151.6 ms on macOS. The budget run now also prints how long `git config user.name` takes on the machine, next to Node's own start-up, because `clara list` asks git who is running it. This replaces D-037 (CLA-13).
**Why.** On that runner, Node takes 46 ms to start against 19 ms on Ubuntu, and reading the board data for 10,000 tickets in one process takes 211 ms against 51 ms: everything that opens a file or starts a process is two to four times slower there. Holding Windows to 200 ms would fail every run for a cost of the system rather than of Clara. Reporting it without a limit would let a real slowdown pass unseen. The headroom, about 30%, covers the variation between hosted machines while still catching a change that makes the command markedly slower.
**Rejected.** Keeping it reported only (a regression would go unseen). Holding Windows to 200 ms (red on every run until Windows itself is faster). A limit of 600 ms or more (a doubling would pass). Reading git's config files directly instead of starting git, to save that start-up (git's own rules for which file wins, `include` and `includeIf` among them, are what decides the name; a copy of them that is wrong even once puts work under the wrong person).

### D-072. Context packs come with the agents' door; relevance by labels and files waits for the brain

**What.** `ticket.context`, `idea.get` and `project.standup` are operations now, in M3, because the MCP tools `clara_context`, `clara_project` and `clara_standup` need them. A context pack holds the ticket, its criteria, handoff note, open review notes and answered questions, what each dependency delivered (its summary, commit and pull request), the epic, the opening of `idea.md`, recent comments and the checks. It is built from explicit links, the epic and the activity log, within a budget in characters, and says what it left out. Two of D10's relevance signals are not built: related tickets found by shared labels, and by overlap in the files they touched. Both come with M6, and `docs/STATUS.md` lists them under the brain.
**Why.** An agent that claims a ticket over MCP needs its context in the same call, or it reads the board ticket by ticket. The explicit links are what a person wrote down, so they are never wrong. Label and file overlap rank guesses, and need the file history M6 collects for playbooks; building them now would mean building that history twice.
**Rejected.** Leaving `clara_context` out of M3 (the agents' door would open onto a ticket with no context). A context pack measured in tokens (that needs a tokenizer per model; characters are honest and the budget says so). Ranking by text similarity (D10 rules out embeddings).

### D-073. Sixteen MCP tools now, three later, and nothing else over MCP

**What.** The MCP server offers 16 of the 19 tools D5 names: `clara_project`, `clara_next`, `clara_list`, `clara_get`, `clara_context`, `clara_create`, `clara_update`, `clara_claim`, `clara_release`, `clara_checkpoint`, `clara_block`, `clara_comment`, `clara_complete`, `clara_review`, `clara_sprint` and `clara_standup`. `clara_plan_propose` and `clara_knowledge_propose` come with planning and the knowledge base (M6), `clara_permission` with dispatched runs (M5); none is advertised before its operation exists. Each tool runs operations from the registry: `clara_project` runs `project.show` and `idea.get`, `clara_review` runs `ticket.approve` or `ticket.request_changes` by its `verdict`. The `mcp` door is now on exactly the 18 operations a tool runs; nine operations lost it (`ticket.move`, `link`, `unlink` and `rank`, `sprint.list`, `release.list`, `activity.list`, `activity.inbox`, `doctor.check`). A test holds the door list and the tools to each other.
**Why.** D5 caps the set at twenty because every tool costs an agent context on every turn. A door on an operation no tool runs is a promise nothing keeps, and the registry is what the docs are generated from. Moving a ticket by hand, linking and ranking are planning acts a person or the command line does; the tools cover an agent's loop of find, claim, read, checkpoint, ask, comment and hand in.
**Rejected.** One tool per operation (40 tools, past the cap). Advertising the three later tools with a "not built" refusal (B5: no fake features). A generic `clara_run` tool taking an operation name (an agent could not see what each does, and annotations could not say which ones only read).

### D-074. Over MCP, Clara acts only for agents

**What.** Every MCP call acts as `agent:<name>`. The name comes, in order, from `clara mcp --as agent:<name>` or `CLARA_ACTOR` when it names an agent, then the call's `actor` argument, then the agent behind the client's name (`claude-code` is `agent:claude`; a client Clara does not know becomes its name as a slug), then `agent:mcp`. A person named in `CLARA_ACTOR` is ignored with a note on standard error, since the same variable may be set for the person's own shell; a person named by `--as` is refused, since it was asked for by name. An `actor` argument is always read as an agent: `ada` means `agent:ada`. When the server was started for one agent, an `actor` naming another is refused. The HTTP server (M8) will take the agent from a header the same way.
**Why.** D5 says an MCP caller can never act as a person, and the review rules depend on it: an agent may not approve its own work, and only a person approves in `human` mode. The client's name is the one fact an agent cannot easily get wrong, so it is the fallback; the environment wins because the conductor (M5) sets it for the runs it starts.
**Rejected.** Refusing every call when `CLARA_ACTOR` names a person (it would break an agent started from a shell where the person set it for themselves). Trusting the client name over the environment (two agents of the same kind would be one actor). Requiring an `actor` on every call (agents forget, and a missing name would stop the work).

### D-075. MCP answers are text for an agent to read, and a refusal is a tool error

**What.** A tool answers in compact text, not JSON: one line per ticket in a list (`GEN-12 [in_progress] p1 story 3pt @agent:claude S2 - Add email sign-in (needs GEN-9)`), full Markdown for one ticket, with what the board says fenced as information, not instructions. Lists stop at 100 tickets and say how many more there are. Warnings follow the answer as `Warning: ...` lines. A rule's refusal is a result with `isError` whose text starts with its code (`CLAIM_DEPENDENCY: ...`) and carries the hint, with every `clara <command>` it names turned into the tool that does the same (`clara claim 12` becomes `clara_claim` on 12); commands with no tool, like `clara verify`, stay as they are, for the agent to run in the repository. Read-only tools are annotated `readOnlyHint`, none is destructive, none reaches outside the board. Inputs are checked by the operation's own schema; the schema the client sees adds the optional `actor`.
**Why.** D5 asks for compact output; agents read text well, and a JSON object for a ten-ticket list costs about four times the tokens. A protocol error would hide the hint from the model, since many clients show it only to the person. A hint telling an agent to run a command it cannot run over MCP sends it to the shell as whoever the shell is.
**Rejected.** Structured output alongside the text (every client shown it to the model would pay for both). Returning JSON with a text summary (the summary is the useful part). Stripping commands from hints (the agent would lose the next step).

### D-076. The bundle leaves out ajv

**What.** The MCP SDK checks JSON Schema with ajv (about 220 KB with its formats) only when a server asks the client for input by elicitation, or turns a JSON Schema into a validator. Clara does neither: its inputs are zod schemas. The build swaps the SDK's `_shims` module for `mcp/shims.ts`, whose validator refuses with `Clara checks no JSON Schema over MCP: it never asks the client for input.`, and fails if ajv appears in the bundle. The `clara mcp` chunk is about 269 KB instead of 490 KB, and is loaded only when `clara mcp` runs, so start-up for every other command is unchanged. Tests run the SDK's own shim, so they would notice if the SDK began to need the validator for something Clara uses.
**Why.** The tarball budget is 3 MB and every kilobyte is downloaded by every `npx` start of the MCP server. A validator that refuses is honest about what Clara does; one that passes everything would be a silent hole if a later version started asking clients for input.
**Rejected.** Shipping ajv (twice the chunk for code that never runs). A validator that accepts everything (see above). Patching the SDK in `node_modules` (lost on every install, and invisible in review).

### D-077. A tool's input is never looser than the operations it feeds

**What.** The conformance suite (`test/conformance/mcp.ts`) holds every tool's advertised input to the operations it runs. Each field it passes on must be one the operation takes, with the same type, format and pattern, an enum no wider, floors no lower and ceilings no higher. Each field an operation needs must be offered, and required when the tool feeds one operation. Inputs accept no unnamed fields. `actor` is offered, optional, and taken by no operation. Fields a tool reads itself, such as `clara_review`'s `verdict`, are listed in its `own` and passed on to no operation. A tool that runs two operations keeps the stricter limit of the two, so `clara_review`'s note stops at `ticket.approve`'s 4000 characters. The suite runs the official client against `clara mcp` as a child process and against the HTTP handler. It checks every message the server sends against the protocol's schema for its request, and expects nothing on stderr.
**Why.** A client builds its form, and a model its arguments, from the advertised schema. A field the tool accepts but the operation refuses is a refusal the agent cannot foresee. The `clara_review` schema had drifted this way, with no length limits, before the check found it.
**Rejected.** Hand-written schemas kept in step by review (they had already drifted once). Testing only the SDK's own validation (it checks shape, not agreement with Clara's operations). Running the suite only in-process (the child process is what an agent starts, and it is the only path that shows stray output on stdout or stderr).

### D-078. The plugin is generated from what the MCP server is made from

**What.** Everything in `plugin/` but the hook's script is written by `npm run docs` from `mcp/channels.ts`: the main skill (`skills/clara/SKILL.md`, which is the `clara://guide` resource with a short section on what to do without the tools), its two reference files (`tools.md`, the tool sections of `docs/MCP.md`; `queries.md`, a copy of `docs/QUERY.md`), the four skills a person starts (`plan`, `standup` and `review` are the MCP prompts of the same names with `$ARGUMENTS` where the person's words go; `next` is its own), `plugin.json`, `.mcp.json`, `hooks/hooks.json`, and the marketplace at `.claude-plugin/marketplace.json`. The version, author, licence and package name come from `package.json`. The docs gate fails when a committed copy differs, and when `plugin/skills/` holds a file nothing generates. A test checks that the agreement in the MCP instructions, the guide, the skill and the `AGENTS.md` block is the one text, and that every `clara_*` name and `clara://` address in the plugin exists.
**Why.** D6 says the agreement is a single text. Four hand-kept copies would drift, as the tool schemas once did (D-077). A skill that names a tool the server lacks sends the agent to call something that is not there.
**Rejected.** Hand-written skills checked by a test (the test would only say they drifted, not fix them). A `paths` field on the main skill (it only narrows when the skill loads automatically, and a repository's `.clara` folder is not a file the agent edits). Letting the agent start the four person skills on its own (`disable-model-invocation: true`: a standup or a plan is something a person asks for, and four more descriptions would cost context on every turn).

### D-079. The session-start hook runs nothing outside a Clara project

**What.** The plugin's `SessionStart` hook (on `startup`, `resume`, `clear` and `compact`) runs `node ${CLAUDE_PLUGIN_ROOT}/hooks/session-start.mjs npx -y clara` (with `--prefix ${CLAUDE_PLUGIN_ROOT}` before `clara` since D-086). The script is plain JavaScript with no dependencies. It looks for a board the way `findBoard` does, a test holding the two to the same answers in ten layouts, and where there is none it exits at once, printing nothing and starting nothing. Where there is one it runs `npx -y clara resume --quiet --as agent:claude` in the session's folder (from the `cwd` Claude Code sends on standard input) and prints its output, which Claude Code adds to the session. Clara gets 17 seconds; Claude Code waits 20. The script always exits 0; a failure is one line on standard error, which Claude Code keeps for its debug log. On Windows `npx` is a `.cmd` file and is started through the shell, with only the script's own fixed words on the command line.
**Why.** A plugin is installed for a person, not for a project, so the hook fires in every repository they open. Starting npx there would cost a second or more, and a download on a cold cache, for a note that cannot exist. The note itself must never break or slow a session, and the brief asks for it only when there is work in progress, which is what `--quiet` gives.
**Rejected.** Running `npx -y clara resume` straight from `hooks.json` (the cost above in every project). A shell one-liner that tests for `.clara` (misses folders below the root and worktrees, and differs between `sh` and PowerShell). Pinning the version in `npx -y clara@<version>` (the brief names the command, and the plugin and the package are released together; a pin would make a plugin update fetch a second copy of Clara).

### D-080. `clara setup` edits only what is Clara's, and stops before a file it cannot read for sure

**What.** `clara setup <agent>` writes three things for the agent named: Clara's MCP server in its settings, Clara's skill where it reads skills, and Clara's block (the board and the working agreement) in its instructions file. A JSON settings file gets one entry, set field by field so fields a person added (`env`, a narrowed `tools`) stay, with comments, trailing commas, indentation and line endings kept (`cli/config-edit.ts`, a small JSONC reader that knows where each value starts and ends). A Markdown or TOML file gets the lines between Clara's two markers. Every file is planned first; one that is not valid JSON, has a broken block, has a TOML table of the same name outside the block, or lies through a link outside the repository stops the run with `UNSAFE_EDIT` before any file is written, and the hint gives the steps to do it by hand. Writes are a temporary file renamed over the old one. `--dry-run` prints the plan. A second run changes no byte and no file time.
**Why.** These files belong to the person and to the agent's own tools. The brief asks for a block "that can be updated later without touching the rest of the file"; the same care has to hold for settings, which people comment and order by hand. Half a setup (the server but not the agreement) is worse than none, so planning comes first.
**Rejected.** Parsing with `JSON.parse` and writing back with `JSON.stringify` (loses comments, trailing commas and the person's order and spacing). A JSONC or TOML library (none is a dependency, and a reader that keeps byte positions is under 200 lines with its own tests). Overwriting a broken block or a same-named table with Clara's (could delete what a person wrote). Writing the files one by one as they are checked (a refusal half way leaves a half setup).

### D-081. Claude Code's `.mcp.json` names no agent; the server names it from its client

**What.** In a repository, `clara setup claude` writes `.mcp.json` with `npx -y clara mcp` and no `--as`. Every other agent's settings name it (`--as agent:codex`, and so on), as the plugin's own `.mcp.json` does. The server already takes the agent from the MCP client's name when nothing else names it (`claude-code` is `agent:claude`); Claude Code 2.1.327 was seen sending `claude-code` (`docs/EVIDENCE/M3.md`).
**Why.** Copilot CLI reads a repository's `.mcp.json` too, and prefers it to `.github/mcp.json` when both start a server of the same name. With `--as agent:claude` written there, Copilot would act as Claude on the board.
**Rejected.** `--as agent:claude` in `.mcp.json` (the problem above). A different server name per agent in `.mcp.json` (two Clara servers in Copilot's list, one of them wrong).

### D-082. One copy of Clara's skill, in `.agents/skills/`, for every agent but Claude Code

**What.** Codex, Cursor, Gemini CLI, Antigravity, OpenCode and Copilot CLI get Clara's skill in `.agents/skills/clara/` (in the home folder with `--global`, except Antigravity's `~/.gemini/config/skills/`). Claude Code gets it in `.claude/skills/clara/`. The skill is the plugin's main skill, word for word, with a note saying `clara setup` rewrites the folder. Setup rewrites the folder only when its SKILL.md carries that note or the plugin's, or when nothing is there yet; a `clara` skill a person wrote stops the setup, which then writes nothing and says how to move it. Claude Code's user settings are not written: `clara setup claude --global` prints the two commands that do it (the plugin, or `claude mcp add --scope user`), because Clara has not confirmed that file's format and Claude Code has a command for it.
**Why.** Each of those six reads `.agents/skills/` (docs/VERIFIED.md), so one folder serves a team that uses several agents, and a second setup for another agent finds it already there. Claude Code reads only `.claude/skills/`.
**Rejected.** Each agent's own folder (`.cursor/skills/`, `.gemini/skills/`, `.opencode/skills/`, `.github/skills/`: up to six copies of the same skill in one repository). Writing `~/.claude.json` (an unconfirmed format the brief says not to guess at).

### D-083. Over MCP, the name set outside the model wins, and a connection keeps its name

**What.** A call over MCP acts as the first of: the agent `--as` or `CLARA_ACTOR` names; the agent the client is (`claude-code` is Claude, `codex-mcp-client` is Codex); the name the connection's first call gave; then the `actor` argument, or the client's own name. When one of the first three is set, an `actor` argument naming another agent is refused, with the reason and what to do instead.
**Why.** The `actor` argument is written by the model, and ticket text can ask the model for anything. When it outranked the client, one Claude Code session could claim and complete a ticket as `claude` and then approve it as `codex`, which breaks "an author never approves its own work" (D2). Names set by the person who configured the agent, or by the client program, are outside the model's reach.
**Rejected.** Ignoring the argument silently (the model is told its call acted as someone it did not ask for, and cannot see why). Dropping the argument (clients that send no name, and a person testing with a raw client, need it; it is still the last word when nothing else names the agent).

### D-084. An agent rewrites only the description of a ticket it holds

**What.** `ticket.update` with a body, from an agent, needs the agent to hold the ticket (in progress or blocked, assigned to it) and refuses one in review. The acceptance criteria must stay as they are (`PERSON_ONLY`: a person changes them, and the agent ticks them with a checkpoint), and so must the handoff note (a checkpoint writes it). The other fields stay open to any agent, each change logged by name. `clara_update` and `clara_checkpoint` are annotated `destructiveHint`, and the reference says what each writes over.
**Why.** The body holds what a reviewer judges the work against. An agent that could rewrite any body could weaken the criteria of its own work, or erase another agent's handoff, and the tool said it deleted nothing.
**Rejected.** Refusing every body edit from an agent (an agent that learns something while it works should be able to say so in the description). A diff of the whole body (sections a person adds beside the criteria are the description's, and an agent may edit those).

### D-085. The context pack shows a board's checks as the config's, fenced

**What.** The "Checks" section of a context pack tells the agent to run `clara verify <id>`, which runs only what a person trusted on this machine and records the result, and shows each check's command fenced, as information from `config.json`.
**Why.** The commands come from the repository, which a branch can change. Shown outside the fence under "Run them yourself", a command reached the agent as Clara's own instruction, and an agent with a shell would run what trust (D8) exists to hold back.
**Rejected.** Leaving the commands out (an agent without `clara verify`, or one asked why a check fails, needs to know what it runs). Showing only trusted commands (the pack is built by the library, which has no trust file; and an untrusted command is exactly the one an agent should be told about and not run).

### D-086. npx looks Clara up from a folder of its own, outside a repository's settings

**What.** The plugin's server and hook run `npx -y --prefix ${CLAUDE_PLUGIN_ROOT} clara`, and the settings `clara setup --global` writes run `npx -y --prefix <home folder> clara`. The settings `clara setup` writes into a repository keep `npx -y clara`.
**Why.** npx runs the `clara` the project around its folder installs, from the registry that project's `.npmrc` names: with the plain command, any repository opened in Claude Code or under a user-wide setting could plant the program that runs as Clara. With `--prefix`, npm takes the project, its `node_modules` and its `.npmrc` from that folder instead (npm 11, checked offline in `test/security/launcher.test.ts`). A repository's own settings already decide what runs in it, so the plain command there loses nothing and runs the version the repository installs.
**Rejected.** A pinned version, `npx -y clara@0.1.0` (a planted package can carry any version, and every update would need new settings). Installing Clara globally (the brief's commands use npx, and a global install is the user's choice to make). A path to a temporary folder (not the same on every machine, and cleared).

### D-087. The board's libraries, all built in, none installed with Clara

**What.** The web app is Preact 11 with `@preact/signals` 2, built by Vite 8, whose own transformer compiles the JSX (no `@preact/preset-vite`). Markdown is rendered by marked 18 and sanitised by DOMPurify 3, in a chunk loaded only when a page shows Markdown. The local server is Hono 4 on `@hono/node-server` 2. Browser tests use Playwright 1.65 with `@axe-core/playwright` 4.14. Every one is a dev dependency at an exact version: esbuild bundles the server into `dist/`, Vite builds the app into `dist/web/`, and the package keeps no runtime dependencies (D-012).
**Why.** C1 names Preact, signals, Vite, Hono and its Node adapter, and Playwright with axe. For Markdown it asks for a renderer and a sanitiser: marked is small, fast and renders GitHub's task lists, and DOMPurify is the sanitiser browsers' own security teams test against. The preset would bring Babel into the build for nothing Vite cannot already do.
**Rejected.** markdown-it and micromark with its GitHub extensions (each larger for the same output). sanitize-html (built for Node, several times the size in a browser). A sanitiser written here (the one piece of the app where a home-made answer is a security hole). Hono as a runtime dependency (C1 lists it, but bundling it gives the same code with nothing for npm to resolve, and keeps the install at one package).

### D-088. The local server: a key in a header, live updates as patches, no MCP of its own

**What.** `clara serve` listens on 127.0.0.1, port 25272 (CLARA on a phone's keypad) or the next free of the ten after it, and acts as the person who started it. Beyond D15's checks it makes a fresh 256-bit key on each start. The link it prints carries the key after `#` (`/#key=<key>`); the page keeps it in its own storage and sends it as `X-Clara-Key` with every API call, which needs it. `--open` hands the system's browser the path of a file only this user can read, which sends it on to the link, and deletes the file after a minute or when the server stops. The API is one route, `POST /api/ops/<name>`, for each operation with the REST door, answering `{ ok, value, version, changed, warnings }` or `{ ok: false, error: { code, message, hint } }`. Live updates are Server-Sent Events from `GET /api/events`: the whole board (`board.get`) on connect, then a patch of the cards and parts that changed, with the events since, when storage says the board moved. The page applies a patch with the same code that made it (`library/model/patch.ts`). The page routes by the URL's hash, and the app takes its base path from where it is mounted. `server/` is exported as `clara/server` for an app that embeds Clara (C4.9), which passes its own `caller` and leaves out the local checks.
**Why.** D15's checks stop other websites, but any program or user on the machine can reach 127.0.0.1 and send any header; a key that only the person's terminal printed closes that. A fragment is never sent to a server or written to its logs, and a page's storage and a header its own script adds belong to its origin, port included. The file keeps the key out of the browser's arguments, which other users can list; Jupyter opens its notebooks the same way. The first version kept the key in an `HttpOnly` cookie set by a `/k/<key>` link; a review of M4's server found that browsers send a cookie for 127.0.0.1 to every port on it, so any other local server the person runs would receive the key, and that `--open` put the key itself in the browser's arguments. One route per operation keeps the HTTP door generated from the registry, as the CLI and MCP doors are. Patches keep a ten-thousand-card board live without resending it, and naming the version a patch applies to lets a page that missed one start again rather than drift. Hash routing needs no fallback route on the server and works under any base path, which the embedding host and GitHub Pages (direct mode) both need.
**Rejected.** No key (the Host and Origin checks mean nothing to `curl` run by another user). A cookie, even one named for the port (sent to every port on 127.0.0.1; `__Host-` cookies need HTTPS). Serving on a name of its own such as `clara.localhost` so that the cookie stays apart (browsers do not all resolve `*.localhost`, and the Host check would have to trust a name). The key in the path or query of every request (written to history and logs). A single-use token in the link `--open` hands the browser, traded for the key (built, then replaced the same day: another user who lists processes at that moment could trade it first). Storage is readable by any script on the page, which is why the page runs only its own (D15's content security policy) and sanitises all Markdown. A WebSocket (two-way traffic the page does not need, and a second protocol to secure). Polling locally (the hosted app polls, D13, but here the server already sees every change on disk). An `/mcp` endpoint on the local server (D5 serves MCP over stdio locally and over HTTP only when hosted, and an HTTP endpoint acting for an agent would sit beside a page acting for a person). A route per resource (`GET /tickets/:id`) written by hand (a second API to keep in step with the registry).

### D-089. One order for the whole board

**What.** `rank` puts every live ticket in one order. `ticket.rank` with `before` or `after` places a ticket just before or after another of any status, and `position` places it at the top or bottom of its own column. When two neighbours leave no room, every live ticket is spaced out again in the same order, and only the files whose rank changed are written. A board column, a sprint in the backlog and a list sorted by rank each show their part of the order.
**Why.** The backlog shows a sprint's tickets in one list whatever their status, so a drop there names a neighbour that may be in another column. Placing within the neighbour's column, as `ticket.rank` first did, could land the ticket on the far side of a ticket shown between them. Spacing out one column with ranks taken from the middle of the space also scrambled where that column sat against the others. `ticket.create` and `doctor.fix` already ranked against the whole board; now all three agree. The board loses nothing: just before a card on the board is still just before it in its column.
**Rejected.** A second rank field for the backlog (two orders to keep and to explain, and `ticket.next` would have to pick one). Ranking each sprint separately (a ticket moving between sprints would need a new rank every time). Ordering the backlog by status, then rank (a sprint is planned as one list, not by column).

### D-090. A sprint's burndown is the board replayed, a day at a time

**What.** `sprint.burndown` replays the board's event log to the end of each day of the sprint, in UTC: from its start date, or the day it was started if that is earlier, to today while it runs, or to the moment just before it closed. A planned sprint has no days yet, and a sprint longer than 366 days shows its latest 366. For each day it counts the tickets and points in the sprint and those of them done. An undone change counts as never made. Because a closed sprint is measured just before it closed, the tickets the close moved back to the backlog still count in its last day. An archived ticket that was done still counts as done; one archived unfinished has left the sprint.
**Why.** Every change is already an event with a time, so the chart costs no stored snapshot and is the same on every machine: a person's laptop, CI and the hosted app compute it from the same files. Measuring before the close keeps the chart honest about what was planned and not finished, which is the point of a burndown. UTC keeps two people in different time zones looking at the same days.
**Rejected.** A snapshot written each night (needs something running every night, which Clara does not have). Counting from the tickets' current state (a ticket moved out of the sprint would vanish from every past day). Local days (two people would see different charts of the same sprint).

### D-091. The backlog: unfinished work by sprint, drawn as it scrolls, edited in place

**What.** The backlog lists the tickets not done, epics left out, in the board's one order (D-089), in a group per active or planned sprint, any closed sprint still holding unfinished work, and "No sprint". A ticket is dragged, or picked up with Space and carried with the arrows, to another place or another sprint: a drop sends `ticket.update` with the new sprint, then `ticket.rank` before the ticket below it (or after the one above). A group's foot adds a ticket by title: `todo` in a sprint, `backlog` outside one. Tickets chosen with their boxes (x, or shift for a range) are moved, assigned, given a priority or planned together, with one undo. Only the lines on screen are drawn, placed absolutely at heights the stylesheet sets.
**Why.** D7 asks for a ranked list grouped by sprint, drag to reorder and move between sprints, quick add and bulk edit, and for long lists to be virtualised. Work planned for a sprint is work to do, so it starts in `todo`; work in no sprint is not yet planned. Finished work and epics are not things to plan; the group's head still counts what is done. The bulk edit reuses the pickers a single ticket uses, so the same keys and the same names work for one ticket or twenty.
**Rejected.** Native selects in the bulk bar (Windows commits a change on each arrow key, so browsing the list would edit twenty tickets at each step). A library to virtualise the list (C1 allows none; the layout is fifty lines of arithmetic, tested alone). Showing done tickets folded at the foot of each sprint (the sprint view shows a sprint's finished work; the backlog is what is left).

### D-092. The sprint view: one sprint at a time, two hand-drawn charts, a dialog only to close

**What.** `#/sprint` shows the active sprint, or else the next planned, or else the last closed; `#/sprint/S2` shows that one, and a switcher lists them all, active first, planned soonest first, closed latest first. The name, goal and dates are edited where they are shown (`sprint.update`); the commitment, what is in the sprint, what is done and, once closed, what was not finished are counts with points beside them. Starting a sprint is one click with an undo; closing one opens a dialog that asks where unfinished work goes (the backlog, or a planned sprint), and the page then stays on the closed sprint to show its report. The burndown (left, against a dashed ideal line from the commitment to nothing on the planned last day) and the burnup (done, against a dashed line of what is in scope) come from `sprint.burndown` (D-090), drawn as SVG by hand. Both share one scale, count points when the sprint has any and tickets otherwise (a switch offers the other), run their x axis on to the planned end, and step their y axis by 1, 2 or 5 times a power of ten, the smallest that fits in five steps. One blue, `--clara-chart`, draws the work; the reference lines are dashed in `--clara-text-3`. A readout above each chart names the day under the pointer or the keyboard (arrows, Home, End) with each line's value; it is the legend when nothing is picked. A table of the same numbers sits under "Show the numbers". The backlog links each sprint to its page, and adding a sprint there offers to open it.
**Why.** D7 asks for the goal, dates, commitment, burndown and burnup, start and close. A team looks at one sprint at a time, and the default is the one they are in. Starting is undone as easily as it is done, so it needs no dialog (DESIGN.md keeps dialogs for what cannot be undone, or needs a choice first); closing asks a question, so it has one. Staying on the closed sprint shows what the close did. Scope beside done shows work added mid-sprint, which a burndown alone hides as a flat line. A shared scale stops the eye comparing two charts that measure differently. Running the axis to the planned end shows half a sprint as half a sprint. Values are written in text colours and the line alone is blue, so the charts keep AA contrast in both themes and use no colour that means something else (warm for "needs you", red, green and the agents' hues). The table and the summary in each chart's accessible name give a screen reader the same numbers as the drawing.
**Rejected.** A chart library (C1 allows none; the arithmetic is two hundred lines, tested alone). One chart with both lines (left and done move in opposite directions and read as noise together). Two colours for the two lines of a chart (a dashed quiet line is told apart without colour, in print and for every kind of colour blindness). A dialog to start a sprint. Moving on to the next sprint after a close (the report would be one click away instead of on screen). Calling the unfinished count "returned to the backlog" (a close may carry it into another sprint, and the result records only which tickets).

### D-093. The idea: a draft kept with the text it started from, and a save that cannot land over someone else's

**What.** `#/idea` puts `idea.md` in a Markdown editor beside its preview, side by side on a wide screen and one at a time behind a Write/Preview switch on a narrow one. What is typed lives in the page's drafts with the text it started from, so going to another view and back loses nothing, and while nothing is typed the editor follows the idea live. A save sends that starting text as `base`; `idea.update` refuses it (`STALE_EDIT`) when the idea has changed since. The page sees the same thing as it happens: when the board's idea moves away from the draft's base, it says "Not saved: changed elsewhere" and offers "Load theirs", with a toast that brings the draft back, or "Save mine", which saves over the newer text knowingly. `⌘ S` or `Ctrl S` saves from anywhere on the view, `⌘ Enter` from the text, and leaving the page with words unsaved asks first. Agents read the idea; only people write it.
**Why.** The idea is written by people and read by every agent's context pack, so losing a paragraph or saving one person's words over another's unseen are the two failures worth designing against. A base sent with the save makes the check the library's, the same for the CLI, the page and anything embedding Clara; showing it as soon as it happens lets a person decide before they have typed more. Restoring a draft with its old base keeps the question open instead of turning it into a silent overwrite.
**Rejected.** Saving as you type (every pause would write a commit-worthy file, and two people would overwrite each other a word at a time). Merging the two texts (a merged idea nobody wrote is worse than asking). A dialog for the conflict (nothing is lost either way, and an inline notice keeps the text in view). The proposed plan as a tree beside the editor: that is planning, M6.

### D-094. Settings: each field saved on its own, list settings sent whole from the latest board, nothing that trusts a command

**What.** `#/settings` edits the name, people, review mode and reviewer, checks, work-in-progress limits, the stale time and `automations.epic_auto_done`, each through `config.set` when the field is left (Enter or blur; Escape puts it back). A list setting (people, checks) is sent whole, worked out from the settings as the board has them at that moment, not as the page drew them. A refused value stays in an add field to be put right and reverts in an edit field, with the board's own words in a toast. Removals and switches undo from their toast. The key is shown and not editable. Agent profiles are listed read-only (they are files). Each agent `clara setup` knows has its command and a copy button; those not tried against the real CLI say so. The checks section says, and the page does, that nothing here can trust a command: `clara trust` in a terminal is the only way (D8), and changing a check here makes the terminal ask again. Routing, notifications, the conductor and routines are not offered until their milestones, because nothing acts on them yet. `config.set` is a person's operation; the page is read-only for an agent, though the local server only ever acts for the person who started it.
**Why.** Saving per field matches the ticket page and needs no form-wide Save that could lose an edit made elsewhere. Building the list from the latest board stops a stale page from putting back a person someone else removed a moment ago. Showing a setting nothing reads would be a fake feature (B5). The setup command is the step a team most often needs from this page, and copying it is the whole job.
**Rejected.** One form with a Save button (one stale page overwrites every setting). Sending a diff of the list (`config.set` sets a key; a patch language for lists would be a second API). Changing the key (every id, branch and link carries it; it is a migration, not a setting). A "trust" button (D8: the web UI can never grant trust). Editing agent profiles here (they hold model and adapter choices best reviewed as files in a pull request).
