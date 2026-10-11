# Launch checklist

The steps only a person may take. Clara's build did none of them: nothing was published,
deployed, tagged or changed in repository settings.

## 1. Get the npm name (do this first)

The package is named `clara` (see `DECISIONS.md`, D-001). On 2026-11-16 that name belongs to
another publisher: "Clara.io API wrapper", version 0.4.11, repository `Exocortex/node-clara`.
It also installs a `clara` command.

**Until the name is yours, every `npx clara ...` command in the docs runs their package.**
Do not make the README public before this is settled.

- [ ] Ask the current maintainers to transfer the name, or open a request with npm support
      (`https://docs.npmjs.com/policies/disputes`). npm does not transfer names that are in
      active use; this package was last published years ago but its page was modified in 2026.
- [ ] If the name cannot be obtained, pick a fallback that was free on 2026-11-16
      (`clara-project-management`, `clara-pm` or `@sherwinvishesh/clara`): change `"name"` in
      `package.json`, run `npm run ci`, and commit. The name is read from that one place.
- [ ] Re-check before publishing: `npm view <name>`.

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
  - [ ] Create a granular access token on npmjs.com that can publish `clara` and expires in a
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

Later milestones add their steps below (Vercel, the OAuth app, GitHub Pages, release-please).
