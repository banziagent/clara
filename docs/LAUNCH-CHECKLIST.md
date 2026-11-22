# Launch checklist

The steps only a person may take. Clara's build did none of them: nothing was published,
deployed, tagged or changed in repository settings.

## 1. The npm name

The package is named `clara-ipm`, for Clara intelligent project management (D-135). It
installs two commands, `clara` and `clara-ipm`. `npm view clara-ipm` found nothing on
2026-11-24. The Claude Code plugin, the settings `clara setup` writes and the workflows
`clara github setup` writes all start Clara through npx by that name, so they work only once
it is published.

- [ ] Re-check before the first publish: `npm view clara-ipm` must say it is not found.
- [ ] The first publish claims the name (section 3).

## 2. Repository

- [ ] Add the second maintainer's GitHub handle to `.github/CODEOWNERS`.
- [ ] Make the repository public when ready. CI then runs the full matrix, and CodeQL and
      dependency review start working (D-004, D-027).
- [ ] Protect `main`: require the check named "CI passed".
- [ ] Turn CI on for pushes again (D-028). During the build it was limited to pull requests
      and manual runs to save runner minutes. Once the repository is public, standard runners
      are free: add `push: { branches: [main] }` under `on:` in `.github/workflows/ci.yml` and
      `.github/workflows/codeql.yml`. Until then, run it with `gh workflow run ci.yml --ref main`.

- [ ] Turn on private vulnerability reporting (Settings, then Security, then "Private
      vulnerability reporting"). `SECURITY.md` sends reporters there.

## 3. Publishing to npm

`.github/workflows/release.yml` publishes. Only a person can start it, and it runs every gate
first. It refuses unless the version typed matches `package.json`. A dry run, the default,
packs everything but uploads nothing. It authenticates with npm's trusted publishing, so after
the first version there is no token to keep or leak (D-067).

- [ ] Do step 1 first: the name must be yours.
- [ ] Create an environment named `npm` (Settings, then Environments). Add the second
      maintainer as a required reviewer, so every release waits for a second person.
- [ ] Rehearse: `gh workflow run release.yml --ref main -f version=<version in package.json>`.
      This is a dry run. Read the list of files it would publish in the run's log.
- [ ] The first version. npm sets up a trusted publisher from the package's settings page,
      which exists once a version does. For that first upload:
  - [ ] Create a granular access token on npmjs.com that can publish `clara-ipm` and expires in a
        day.
  - [ ] Add it as a secret named `NPM_TOKEN` on the `npm` environment, not on the whole
        repository.
  - [ ] Run `gh workflow run release.yml --ref main -f version=<version> -f dry_run=false`.
- [ ] Set up trusted publishing. On npmjs.com, open the package's Settings, then Trusted
      publishing. Choose GitHub Actions, then enter:
  - user: `sherwinvishesh`
  - repository: `Clara`
  - workflow: `release.yml`
  - environment: `npm`
- [ ] Delete the `NPM_TOKEN` secret and revoke the token.
- [ ] Under the package's Publishing access, choose "Require two-factor authentication and
      disallow tokens". From now on only `release.yml`, on this repository, can publish.
- [ ] Check the provenance: the package page on npmjs.com shows a "Provenance" section that
      links to the commit and the workflow run.

## 4. GitHub workflows

Clara keeps its own board with its own Action: `.github/workflows/clara.yml` (validate on pull
requests, sync by hand) and `.github/workflows/pages.yml` (the website, by hand: the landing
page from `site/`, the docs under `docs/` and Clara's own board under `board/`). Both
build the Action from the checkout, so they work before anything is published. The workflows
`clara github setup` writes for other repositories run `npx clara-ipm@<version>`, so they wait
for step 3.

- [ ] Turn on GitHub Pages: Settings, then Pages, then Source: GitHub Actions. Then
      `gh workflow run pages.yml --ref main`, open the site, its docs and `board/`, and put the
      site's address in the README.
- [ ] If `main` is protected, let GitHub Actions push to it, or sync cannot commit the board.
- [ ] When CI runs on pushes again (step 2), add `push: { branches: [main] }` to `clara.yml`
      and `pages.yml`, and give the sync job `if: github.event_name != 'pull_request'`.
- [ ] For the `work` workflow in a repository that uses it: add the agent's key as a
      repository secret (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY`), and under
      Settings, Actions, General, allow GitHub Actions to create and approve pull requests.
      Pull requests opened with the workflow's own token start no workflows; to run CI on
      them, give the workflow a GitHub App's token instead (`token:` input of the Action).
- [ ] For `digest`: a `CLARA_WEBHOOK_URL` secret with the Slack, Discord or other webhook.
- [ ] Publish the Action on the GitHub Marketplace if wanted: from a release of this
      repository, choose "Publish this Action to the GitHub Marketplace". `action/action.yml`
      is the action; users then write `uses: sherwinvishesh/Clara/action@<commit>`.

## 5. The Claude Code plugin

The plugin is in `plugin/`, listed by the marketplace at `.claude-plugin/marketplace.json`,
and generated by `npm run docs`. Claude Code 2.1.327 validated it, installed it and connected
to its server during the build (`docs/EVIDENCE/M3.md`). Its MCP server and its hook start
Clara through npx by name, so all of this waits for step 3.

- [ ] Add an icon: a square PNG, 512 to 2048 px a side, under 2 MB, at
      `plugin/.claude-plugin/icon.png`. Claude Code's validator warns without one
      (`ICON_MISSING`). The listing takes the icon only the first time the plugin is saved or
      submitted, so add it before that.
- [ ] Run one session in a Claude Code that is signed in, in a throwaway repository with a
      board: `/plugin marketplace add sherwinvishesh/Clara`, `/plugin install clara@clara`,
      then ask it to call `clara_project` and `clara_next`. The build could not: its Claude
      Code had no sign-in, and the build may not use yours (`docs/EVIDENCE/M3.md`).
- [ ] Put the install line in the README: `/plugin install clara --marketplace
      sherwinvishesh/Clara` (Claude Code 2.1.275 or later), with `clara setup <agent>` for
      the other agents.
- [ ] Optionally submit it to the plugin directory. Check first with
      `claude plugin validate plugin --profile directory`.

## 6. The one real Claude Code run

The build may run Claude Code once for real, capped, but only on a sign-in it has, and it may
not use yours (D-113). Until this step is done, Clara labels its Claude Code adapter
"experimental, not tested against the real CLI".

- [ ] On a machine where `claude` is installed and signed in, from a clone of the repository:
      `npm ci --ignore-scripts && npm run build && node scripts/claude-smoke.mjs --yes`. It
      makes a throwaway repository under the OS temporary folder, runs one small ticket
      through `clara start`, sends it back once and starts it again. Each of the two runs is
      capped at 12 turns, $0.40 and 10 minutes. It exits 0 when both runs reach review.
- [ ] Paste the report it prints (also written next to the throwaway repository as
      `report.md`) into `docs/EVIDENCE/M5.md`, and check it for anything you would not publish.
- [ ] If it passed, set `experimental: false` in `library/conductor/adapters/claude.ts`, update
      the Claude Code row of `docs/STATUS.md`, and run `npm run ci`.

## 7. A hosted board on Vercel

Each team that wants a hosted board does this once, for its own repository. The build made
none, and created no OAuth app (B5). [HOSTED.md](HOSTED.md) explains each step.

- [ ] Create a GitHub OAuth app (Settings → Developer settings → OAuth Apps → New). Homepage:
      the deployment's address. Callback URL: `https://<deployment>/api/auth/callback`. Keep
      the client secret somewhere safe.
- [ ] Make the cookie secret: `openssl rand -base64 32`.
- [ ] Import the repository into Vercel, leaving the build settings to `vercel.json`, and set
      `CLARA_REPO`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `CLARA_SECRET` (and
      `CLARA_PUBLIC_READ=true` only for a public repository whose board anyone may read).
- [ ] Deploy, open it, sign in, and move a ticket. Check that the commit on the board's branch
      carries your name.
- [ ] For agents: make a fine-grained token limited to the board's repository with `Contents:
      Read and write`, and point the agent's MCP settings at `https://<deployment>/api/mcp`
      as HOSTED.md shows.

Later milestones add their steps below (GitHub Pages, release-please).
