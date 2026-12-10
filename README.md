<p align="center"><img src="assets/brand/icon.png" alt="Skiller" width="96"></p>

<h1 align="center">Skiller</h1>

<p align="center">See which of your agent skills your agents actually use, check that each one fires when it should, and improve it with a before → after.</p>

<p align="center">
  <a href="https://github.com/isacssw/skiller/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/isacssw/skiller/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/isacssw/skiller?color=1a1a1c"></a>
</p>

<p align="center"><img src="assets/readme/workflow-map.png" alt="A skill's map in Skiller: the bug-fix workflow's map from its entry through its stages to the skills and docs it calls, with one missing skill marked" width="800"><br><sub>Sample skills from the test fixture</sub></p>

> **Unreleased.** Skiller is a desktop app for macOS (Apple silicon) and Linux (x64 and arm64) with no published build
> yet: build it from source below. The Mac app is ad-hoc signed, not notarized. On Linux, evals don't run trials yet
> ([docs/linux.md](docs/linux.md)).

- [What it does](#what-it-does) · [Requirements](#requirements) · [Install](#install) · [Build from source](#build-from-source)
- [Command line](#command-line) · [Team server](#team-server) · [Development](#development) · [Docs](#docs) · [License](#license)

## What it does

A skill is a folder with a `SKILL.md` that an agent loads. Skiller reads the places Claude Code, Codex, Cursor and
others look for them (`~/.claude/skills`, `~/.codex/skills`, `~/.agents/skills`, plugins and more) and shows:

- **Skills:** every skill of yours, ranked by how often Claude Code and Codex loaded it in the last 30 days (read from
  their session logs on your computer), with the quiet ones counted. Add from GitHub, create, edit, sync across agents,
  resolve drift (one skill, several versions) and clashes (one name, different skills), delete with Undo. One copy
  lives in `~/.skiller/sources` and is linked into each agent.
- **Does it fire?** A skill's Check tab: your agent (T3 Code, or any ACP agent such as Claude Code or Codex) drafts six
  prompts, three that should load the skill and three that shouldn't, and one Run sends each to the agent in an empty
  folder in a macOS sandbox (not on Linux yet: [docs/linux.md](docs/linux.md)). The score reads `4/6`; Improve asks
  the agent for an edit you review and apply, and Re-check reads `4/6 → 6/6`.
- **Map:** for a skill that runs others, such as a router whose playbooks call more skills, its map.
- **Deep check:** for coding skills, an optional eval on a sample repository: a suite you approve, trials, transcripts,
  Agree / Disagree on grades, and before / after between runs.
- **Team:** `skiller server` hosts a team on a machine you run. Pair a Mac, share skills, suggest changes and review
  them in the Inbox, and run team evals on the server.

Skiller itself only reaches GitHub (adding a skill, checking for updates) and a team server you pair with. The agents it
runs for evals use their own sign-in and providers.

<p align="center"><img src="assets/readme/before-after.png" alt="Before / after for two runs of the bug-fix workflow's eval: trials passed, work done, required criteria, cost and minutes per trial against their thresholds" width="800"></p>

## Requirements

| What | Why |
|---|---|
| A Mac with Apple silicon, or Linux on x64 or arm64 | The Mac app is built for `arm64` (Intel: see [CONTRIBUTING.md](CONTRIBUTING.md#build-the-app)); Linux gets an AppImage per architecture. Trials use macOS's `sandbox-exec`, so they run only on a Mac. |
| Node.js 24+ and pnpm | To build it. `corepack enable pnpm` if `pnpm -v` fails. |
| A coding agent, signed in (optional) | For drafting and running evals: T3 Code, Claude Code, Codex, Gemini CLI, OpenCode or another ACP agent. Mapping skills needs none. |

## Install

There is no published release yet. Each release on [GitHub Releases](https://github.com/isacssw/skiller/releases) will
have these downloads, and one `SHA256SUMS` to check them against:

| Download | For |
|---|---|
| `Skiller-<version>-arm64.dmg` | macOS, Apple silicon |
| `Skiller-<version>-x86_64.AppImage` | Linux, x64 |
| `Skiller-<version>-arm64.AppImage` | Linux, arm64 |

**macOS:** open the `.dmg` and drag Skiller to Applications. The first open needs **System Settings › Privacy &
Security › Open Anyway**, because the app isn't signed with a Developer ID.

**Linux:** keep the AppImage in a folder you own, so an update can replace it, then check it and run it:

```bash
mkdir -p ~/Applications && cd ~/Applications
# put Skiller-<version>-x86_64.AppImage (or -arm64; `uname -m` says which) and SHA256SUMS here
sha256sum -c --ignore-missing SHA256SUMS
chmod +x Skiller-*.AppImage && ./Skiller-<version>-x86_64.AppImage
```

It needs FUSE 3 (`fusermount3`, the `fuse3` package, which Ubuntu desktops have), not `libfuse2`. What differs from the
Mac: [docs/linux.md](docs/linux.md).

Until then, build it from source below. The app checks GitHub Releases and updates itself after a click, on macOS and
from an AppImage ([docs/releasing.md](docs/releasing.md)).

## Build from source

```bash
git clone https://github.com/isacssw/skiller.git
cd skiller
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm app:package      # macOS: release/Skiller-<version>-arm64.dmg
pnpm app:smoke        # opens the packaged app, waits for the skill map, quits: 0 = ok
pnpm app:package:linux  # Linux: release/Skiller-<version>-x86_64.AppImage (or -arm64), for this machine
```

## Command line

The same engine the app uses, from the checkout:

```bash
pnpm skiller scan                                   # every skill, install and copy
pnpm skiller overview --json                        # the Overview as JSON
pnpm skiller workflow bald-mode/playbooks/bug-fix.md   # a workflow's map, by its entry file
pnpm skiller server --help                          # the team server
```

## Team server

`skiller server` runs headless on a machine your team can reach, listening only on loopback and Tailscale, over TLS
with a pinned certificate. Owners, admins and members have different rights, checked on every write. Setup, pairing,
team evals and running it as a service: [docs/server.md](docs/server.md).

## Development

```bash
pnpm app:dev          # build and run the app from the checkout
pnpm app:renderer     # the UI alone in Vite
pnpm check            # types, oxlint, repository rules, personal-information scan, knip
pnpm test             # node --test, against a fake home: no agent, no network
```

The `verify-skiller` skill ([.agents/skills/verify-skiller/SKILL.md](.agents/skills/verify-skiller/SKILL.md)) drives
the real app with Playwright on a seeded fake home, offline, and records each journey. How the code is laid out and the
rules it follows: [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## Docs

- [docs/server.md](docs/server.md): the team server
- [docs/releasing.md](docs/releasing.md): building, versions, in-app updates and releases
- [docs/linux.md](docs/linux.md): Skiller on Linux, and what differs from the Mac
- [docs/design/style.md](docs/design/style.md) and [docs/design/v0.md](docs/design/v0.md): the look and the data model
- [docs/product/goals.md](docs/product/goals.md) and [docs/product/plan.md](docs/product/plan.md): what it is for and the plan it follows
- [CHANGELOG.md](CHANGELOG.md)

The sample workflow in the tests and screenshots is modelled on `bald-mode` from
[isacstack](https://github.com/isacssw/isacstack), a public skill collection.

## Contributing and security

Bug reports and bug fixes are welcome; read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report vulnerabilities privately:
[SECURITY.md](SECURITY.md). Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE).
