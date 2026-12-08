<p align="center"><img src="assets/brand/icon.png" alt="Skiller" width="96"></p>

<h1 align="center">Skiller</h1>

<p align="center">See every agent skill on your Mac, how your workflows wire them together, and evals that prove they work.</p>

<p align="center">
  <a href="https://github.com/isacssw/skiller/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/isacssw/skiller/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/isacssw/skiller?color=1a1a1c"></a>
</p>

<p align="center"><img src="assets/readme/workflow-map.png" alt="Skiller's Workflows screen: the bug-fix workflow's map from its entry through its stages to the skills and docs it calls, with one missing skill marked" width="800"><br><sub>Sample skills from the test fixture</sub></p>

> **Unreleased.** Skiller is a macOS app for Apple silicon with no published build yet: build it from source below.
> It is ad-hoc signed, not notarized.

- [What it does](#what-it-does) · [Requirements](#requirements) · [Install](#install) · [Build from source](#build-from-source)
- [Command line](#command-line) · [Team server](#team-server) · [Development](#development) · [Docs](#docs) · [License](#license)

## What it does

A skill is a folder with a `SKILL.md` that an agent loads. Skiller reads the places Claude Code, Codex, Cursor and
others look for them (`~/.claude/skills`, `~/.codex/skills`, `~/.agents/skills`, plugins and more) and shows:

- **Overview:** your skills, which agents load them, what has evidence and what needs you.
- **Skills:** add from GitHub, create, edit, sync across agents, resolve drift (one skill, several versions) and clashes
  (one name, different skills), delete with Undo. One copy lives in `~/.skiller/sources` and is linked into each agent.
- **Workflows:** the map of a skill that runs others, such as a router whose playbooks call more skills, with the score
  over time from its eval runs.
- **Evals:** the built-in agent (T3 Code, or any ACP agent such as Claude Code or Codex) drafts a suite, you approve
  it, and trials run in a macOS sandbox on a fixture repository. Results, transcripts, Agree / Disagree on grades, and
  before / after between runs.
- **Team:** `skiller server` hosts a team on a machine you run. Pair a Mac, share skills, suggest changes and review
  them in the Inbox, and run team evals on the server.

Skiller itself only reaches GitHub (adding a skill, checking for updates) and a team server you pair with. The agents it
runs for evals use their own sign-in and providers.

<p align="center"><img src="assets/readme/before-after.png" alt="Before / after for two runs of the bug-fix workflow's eval: trials passed, work done, required criteria, cost and minutes per trial against their thresholds" width="800"></p>

## Requirements

| What | Why |
|---|---|
| A Mac with Apple silicon | The app is built for `arm64` (Intel: see [CONTRIBUTING.md](CONTRIBUTING.md#build-the-app)). Trials use macOS's `sandbox-exec`. |
| Node.js 24+ and pnpm | To build it. `corepack enable pnpm` if `pnpm -v` fails. |
| A coding agent, signed in (optional) | For drafting and running evals: T3 Code, Claude Code, Codex, Gemini CLI, OpenCode or another ACP agent. Mapping skills needs none. |

## Install

There is no published release yet. Build the `.dmg` from source, then open it and drag Skiller to Applications. The
first open needs **System Settings › Privacy & Security › Open Anyway**, because the app isn't signed with a
Developer ID. Once releases are published, the app checks GitHub Releases and updates itself after a click
([docs/releasing.md](docs/releasing.md)).

## Build from source

```bash
git clone https://github.com/isacssw/skiller.git
cd skiller
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm app:package      # release/Skiller-<version>-arm64.dmg
pnpm app:smoke        # opens the packaged app, waits for the skill map, quits: 0 = ok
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
