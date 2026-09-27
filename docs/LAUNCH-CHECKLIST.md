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

Later milestones add their steps below (npm trusted publishing, Vercel, the OAuth app,
GitHub Pages, the first release).
