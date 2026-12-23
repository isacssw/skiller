# Building, installing and releasing

Skiller's source and releases are on GitHub ([isacssw/skiller](https://github.com/isacssw/skiller)). Releases are
published by `.github/workflows/release.yml`; alphas (`0.1.0-alpha.N`) are GitHub pre-releases.

## Build the `.dmg` (macOS)

From a checkout, with Node.js 24 or newer and pnpm (`corepack enable pnpm`). For an Intel Mac:
[CONTRIBUTING.md](../CONTRIBUTING.md#build-the-app).

```bash
pnpm install --frozen-lockfile
pnpm app:package        # app:build, then electron-builder: release/Skiller-<version>-arm64.dmg
pnpm app:smoke          # opens the packaged app, waits for the skill map, quits: 0 = ok
```

The app is ad-hoc signed (`identity: "-"`, no certificate), not signed with a Developer ID and not notarized, as Serra ships today. A downloaded copy is quarantined, so the first open needs System Settings › Privacy & Security › Open Anyway (right-click › Open on macOS 14 and earlier), or `xattr -dr com.apple.quarantine /Applications/Skiller.app`. Each release's notes say so.

Install: open the `.dmg` and drag Skiller to Applications.

## Build the AppImage (Linux)

```bash
pnpm install --frozen-lockfile
pnpm app:package:linux --x64      # or --arm64: release/Skiller-<version>-x86_64.AppImage (-arm64.AppImage)
xvfb-run -a release/Skiller-<version>-x86_64.AppImage --smoke   # 0 = ok; drop xvfb-run on a desktop
```

One AppImage per architecture, as Serra and T3 Code ship, with the static AppImage runtime (`toolsets.appimage` in
`electron-builder.yml`), which needs FUSE 3 and not `libfuse2`. It is unsigned; `SHA256SUMS` is its check. Building on
the architecture it is for is what CI does. Install and what differs from the Mac: [linux.md](linux.md).

## Versions and the changelog

- `package.json`'s `version` is the last released version. The app shows it, and the `.dmg` is named after it.
- `CHANGELOG.md` keeps unreleased changes under `## Unreleased`. Add a line in each change a user would notice.
- `node scripts/release.ts prepare <version>` raises the version and dates the changelog section. Tags are `v<version>`; a version with a `-` is a prerelease.

## In-app updates

The packaged app checks GitHub Releases of `isacssw/skiller` 15 seconds after launch and every 6 hours (`src/app-updates.ts`, `app/main/app-updater.ts`, ported from Serra). The sidebar shows the version and the state. A newer release is downloaded only on a click, checked against the release's `SHA256SUMS`, mounted and checked (bundle ID `dev.skiller.app`, version, intact signature), then swapped in on **Restart to update**. If the app can't replace itself (run from the disk image, or a folder it can't write), it opens the verified disk image instead.

On Linux the AppImage updates the same way. It downloads the AppImage for its architecture, checks it against `SHA256SUMS`, makes it executable and reads the `package.json` inside it (without starting it) to check it is Skiller at the release's version. **Restart to update** replaces the AppImage file you started (`$APPIMAGE`), keeping the old one as `<file>.previous` until the new version opens its window; if it doesn't within two minutes, or exits, Skiller stops it and puts the old file back. When Skiller can't write to the file or its folder, or wasn't started from an AppImage, **Show download** shows the checked file in the file manager, to move over the old one by hand.

An installed alpha is offered newer pre-releases (`includePrereleases`: a prerelease version sees prereleases); a stable version sees only stable releases. "No releases are published yet." means GitHub answered 404. There is no `latest*.yml`: the feed is the GitHub releases list (`/repos/isacssw/skiller/releases`) and each release's `SHA256SUMS`. The download, check and swap are tested with fakes; the first real update end to end is from 0.1.0-alpha.1 to the next alpha. A copy run from source (`pnpm app:dev`) never checks. To try updates locally, serve a releases list on this Mac and set `SKILLER_UPDATES_FEED=http://127.0.0.1:<port>/releases.json` (only a loopback feed is accepted).

A release has four assets, and the updater finds its file by name, so keep these names:

| File | What |
|---|---|
| `Skiller-<version>-arm64.dmg` | The Mac app, Apple silicon |
| `Skiller-<version>-x86_64.AppImage` | The Linux app, x64 |
| `Skiller-<version>-arm64.AppImage` | The Linux app, arm64 |
| `SHA256SUMS` | One `<sha256>  <file>` line for each file above (`node scripts/release.ts sums <dir>`) |

## Publishing a release

1. On a branch `release/v<version>`, run `node scripts/release.ts prepare <version>`: it sets `package.json`'s version and turns `## Unreleased` into `## <version> (<date>)`, which becomes the release notes. Edit that section into short notes for users (what's new, known gaps, and for the Mac how to open an unsigned app).
2. Open a PR and squash-merge it once CI is green. `main` requires a code owner's review; with the maintainer's go, `gh pr merge --squash --admin` when that review is the only block.
3. Dry run from the branch or `main`: `gh workflow run release.yml --ref <branch> -f dry_run=true`, then `gh run download <run-id> -n release-dry-run` and `shasum -a 256 -c SHA256SUMS` in its `release-assets/`.
4. Release: `gh workflow run release.yml --ref main`. It refuses any other branch, a `0.0.0` version and a version whose tag exists. Nothing is tagged by hand: the publish job creates the tag `v<version>` on the exact commit it built (`gh release create --target`), and a version with a `-` is published as a pre-release that isn't marked Latest.

The workflow checks and tests on macOS, builds and smoke-tests the `.dmg`, then tests, builds and smoke-tests an AppImage on an x64 and an arm64 Ubuntu 24.04 runner (on a virtual display). Only when every build passed does one job collect them, write `SHA256SUMS` over all three, and create one GitHub Release with the changelog section as notes, so its download list has the Mac and Linux files side by side. If any build fails, nothing is published.

To check a change to the workflow first, run it from a branch with **dry_run** on (`gh workflow run release.yml --ref <branch> -f dry_run=true`): it builds and smoke-tests every leg and keeps the would-be release folder and `SHA256SUMS` as the run's `release-dry-run` artifact. It creates no tag and no release.

Every PR and push to `main` also builds the app in CI: the `.dmg` (`app`) and both AppImages (`app-linux`), each smoke-tested and kept for a week, and runs the tests on Linux (`linux`).

Signing and notarization are not set up. Adding them needs a paid Apple Developer account and the `CSC_LINK`, `CSC_KEY_PASSWORD` and `APPLE_API_KEY*` secrets in a `release` environment, wired as Serra's `release-publish.yml` does. The AppImages are unsigned either way.

## Publishing the command line

`pnpm cli:build` makes the npm package in `dist/npm/` (git-ignored): one bundled file, no dependencies, for Node.js 20
or newer. **It is not published, and the name is not settled.** `skiller` on npm is another project, so the default is
`@isacssw/skiller`. `NPM_NAME` in `src/cli/name.ts` is the one place it is set. `tests/cli-package.test.ts` packs
the package and runs it on every `pnpm test`.

Once the maintainer has chosen the name:

1. Set `NPM_NAME`. Check that the name is free, or yours: `npm view <name>` says 404 for a free one. A scoped name
   needs an npm account or organization that owns the scope.
2. On the released commit of `main`, with a clean tree: `pnpm install --frozen-lockfile && pnpm test && pnpm cli:build`.
   The package takes its version from `package.json`.
3. Look at what would ship: `cd dist/npm && npm pack --dry-run` lists `LICENSE`, `README.md`, `package.json` and
   `skiller.mjs`, nothing else. Try it on the oldest Node it names:
   `npx -y -p node@20 node skiller.mjs week`.
4. `npm login`, then from `dist/npm`: `npm publish --access public --tag alpha` for a version with a `-`, or
   `npm publish --access public` for a stable one. A version can't be published twice.
5. Check it from an empty folder: `npx -y <name>@<version> week`. A plain `npx <name>` runs whatever the `latest` tag
   points at: look with `npm dist-tag ls <name>`, and set it with `npm dist-tag add <name>@<version> latest`.
6. Only now put `npx <name>` in the README, in place of the clone in "Try it on your own sessions".

## Repository setup

How the public repository is set up, for a fork or a fresh start:

- The `SKILLER_PRIVATE_TERMS` Actions secret: one private word or address per line (names, machine names,
  private repository names, personal emails), the same list as your local, git-ignored `.private-terms`. Without it CI
  checks only shapes (home folders and private addresses everywhere, emails in files) and says so in a warning.
- `pnpm lint:private:history` with your `.private-terms` in place checks every commit before a push.
- Dependabot alerts and security updates, private vulnerability reporting (SECURITY.md links to it), and a protected
  `main` (required checks `check`, `app` and `title`, code owner review, squash merges). The Linux jobs (`linux`,
  `app-linux (x64)`, `app-linux (arm64)`) run on every PR too; make them required once they have passed on `main`.
