# Building, installing and releasing

Skiller's source is on GitHub ([isacssw/skiller](https://github.com/isacssw/skiller)); no release is published yet.

## Build the `.dmg`

```bash
pnpm install --frozen-lockfile
pnpm app:package        # app:build, then electron-builder: release/Skiller-<version>-arm64.dmg
pnpm app:smoke          # opens the packaged app, waits for the skill map, quits: 0 = ok
```

The app is ad-hoc signed (`identity: "-"`, no certificate), not signed with a Developer ID and not notarized, as in Serra and slice 1. On another Mac, open it once through System Settings › Privacy & Security › Open Anyway.

Install: open the `.dmg` and drag Skiller to Applications.

## Versions and the changelog

- `package.json`'s `version` is the last released version. The app shows it, and the `.dmg` is named after it. `0.0.0` means nothing is released yet.
- `CHANGELOG.md` keeps unreleased changes under `## Unreleased`. Add a line in each change a user would notice.
- `node scripts/release.ts prepare <version>` raises the version and dates the changelog section. Tags are `v<version>`; a version with a `-` is a prerelease.

## In-app updates

The packaged app checks GitHub Releases of `isacssw/skiller` 15 seconds after launch and every 6 hours (`src/app-updates.ts`, `app/main/app-updater.ts`, ported from Serra). The sidebar shows the version and the state. A newer release is downloaded only on a click, checked against the release's `SHA256SUMS`, mounted and checked (bundle ID `dev.skiller.app`, version, intact signature), then swapped in on **Restart to update**. If the app can't replace itself (run from the disk image, or a folder it can't write), it opens the verified disk image instead.

Until the first release, a check says "Up to date." ("No releases are published yet." means GitHub answered 404). The download, check and swap are tested only with fakes; no real update has run end to end yet, because nothing is published. A copy run from source (`pnpm app:dev`) never checks. To try updates locally, serve a releases list on this Mac and set `SKILLER_UPDATES_FEED=http://127.0.0.1:<port>/releases.json` (only a loopback feed is accepted).

A release needs two assets: `Skiller-<version>-arm64.dmg` and `SHA256SUMS` (`node scripts/release.ts sums`). Keep those names.

## Publishing a release

`.github/workflows/release.yml` has not run yet. Run by hand (Actions › Release › Run workflow) after a commit that raised the version, it checks, tests, builds, smoke-tests, writes `SHA256SUMS` and creates the GitHub Release with the changelog section as notes. Signing and notarization are not set up; add them as Serra's `docs/releasing.md` describes when Skiller needs them.

## Repository setup

How the public repository is set up, for a fork or a fresh start:

- The `SKILLER_PRIVATE_TERMS` Actions secret: one private word or address per line (names, machine names,
  private repository names, personal emails), the same list as your local, git-ignored `.private-terms`. Without it CI
  checks only shapes (home folders and private addresses everywhere, emails in files) and says so in a warning.
- `pnpm lint:private:history` with your `.private-terms` in place checks every commit before a push.
- Dependabot alerts and security updates, private vulnerability reporting (SECURITY.md links to it), and a protected
  `main` (required checks `check`, `app` and `title`, code owner review, squash merges).
