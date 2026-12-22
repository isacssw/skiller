<p align="center"><img src="assets/brand/icon.png" alt="Skiller" width="96"></p>

<h1 align="center">Skiller</h1>

<p align="center"><b>Did your agent use your skill, and did it follow it?</b></p>

<p align="center">Skiller answers from the session logs Claude Code and Codex already keep on your computer.</p>

<p align="center">
  <a href="https://github.com/isacssw/skiller/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/isacssw/skiller/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/isacssw/skiller?color=1a1a1c"></a>
</p>

Loading a skill isn't following it. Name one, and your own agent holds your last session with it against the skill's
instructions:

```text
$ skiller followed ship

ship: 1 of 3 instructions done, 1 skipped, 1 unclear
  skipped  Wait for a yes before a force-push
           It pushed right after the rebase. You had asked for one commit, not
           for a push.
           "git push --force-with-lease"
  unclear  Run every test
           It ran one test file, and the log doesn't say whether there are more.
  done     Rebase on main
           "git rebase origin/main"
  Judged by Scripted agent, $0.02.
```

And what did all your skills do this week? That comes from the logs alone, and asks no agent:

```text
$ skiller week

5 of your 8 sessions used a skill in the last 7 days.
Your agents started 4 more by themselves.

Loaded, in how many sessions  yours   your agents'
  tdd                             3              2
  bald-mode                       1              -
  grill-me                        1              -
  ship                            1              -
  architect                       -              2

You asked for it by name, and it never loaded
  deslop                  the agent was not shown it
  "now run the deslop skill on the diff before you commit"
  architect               shown to the agent, not loaded
  "use the architect skill to plan the store split"

3 skills of yours could load by themselves and didn't
  handoff, orphan, principle-laziness-protocol

Each session lists 8 skills: about 85 tokens, about 66 of them yours.

Next  skiller session aa000001  where deslop was asked for
```

<sub>Both are what the commands print on the made-up home folder the tests use. The judge there is a scripted agent;
yours is the coding agent you pick.</sub>

Skiller is a desktop app and a command line, in **alpha**: [install](#install) · [command line](#command-line) ·
[what it reads and sends](#what-it-reads-and-what-leaves) · [docs](#docs)

## From a miss to a fix

1. **Receipt.** For each session: the skills your agent was shown, the ones it loaded and how, and the ones you asked
   for by name and never got, with why. It comes from the logs, so it costs nothing and needs no agent.
   `skiller week`, `skiller session --last`
2. **Followed?** Your agent reads the session against the skill and marks each instruction done, skipped or unclear. A
   "done" needs a line of the session, word for word, that Skiller finds in the log; without one it is unclear.
   `skiller followed <skill>`
3. **Review.** Your agent reads the prompts you typed and finds the ones that should have loaded a skill, and the
   requests you keep repeating that no skill covers. Skiller drops a finding whose quote isn't in the log, and one you mark
   wrong never comes back. `skiller review`
4. **Fix.** In the app, a missed prompt goes into the skill's own test. Your agent proposes an edit, you review it, and
   the test runs again: before → after.

To ask inside your agent instead ("did you follow tdd?"), give it
[`skills/skill-receipts`](skills/skill-receipts/SKILL.md).

## What it reads, and what leaves

- **It reads** your skill folders and the logs in `~/.claude/projects` and `~/.codex/sessions`. It writes only under
  `~/.skiller`, and to your skills when you ask it to in the app.
- **Receipts never leave your computer.** From the logs Skiller keeps three files, which only you can read: what each log
  said, without your prompts; when each skill last loaded; and the reviews, which hold the prompts and lines they quote.
  [What is in each](docs/cli.md#what-skiller-keeps).
- **`followed` and `review` ask your own agent,** under your own sign-in. They say which agent will read what, and send
  nothing until you say yes. What looks like a password or key is taken out first, which can miss one.
- **Where that agent runs:** in a sandbox that can't read the files in your home folder. The exception is T3 Code, which
  runs it on its own server, where Skiller can't hold it to read-only or stop it.
- **Tests** run your agent too, when you press Run, under a spending cap.
- **Skiller itself reaches** only GitHub (adding a skill, checking for updates) and a team server you pair with.
- **`skiller card`** makes a picture to share with numbers only. `--names` adds the names of skills, never a prompt, a
  project or a path.

## How it differs

Claude Code's `/skill-doctor` reports how often its skills are used and what they cost in context. Skill managers
install skills and keep them in sync. Skiller does some of both, and starts from another question: what happened in
your own sessions, in Claude Code and Codex together. What you asked for and didn't get, whether the skill was followed,
and whether an edit fixed it.

Two things it is careful about: sessions your agents start are counted, but never as yours, and a skill that loads only
when you name it (`disable-model-invocation: true`) is never called unused.

## Requirements

| What | Why |
|---|---|
| A Mac with Apple silicon, or Linux on x64 or arm64 | The Mac app is built for `arm64` (Intel: see [CONTRIBUTING.md](CONTRIBUTING.md#build-the-app)); Linux gets an AppImage per architecture. Tests, and reviews by any agent but T3 Code, run in macOS's `sandbox-exec`, so only on a Mac. Receipts work on both. |
| Node.js 24+ and pnpm | To build it, or to run the command line from a checkout. `corepack enable pnpm` if `pnpm -v` fails. |
| A coding agent, signed in (optional) | For the reviews and tests: T3 Code, Claude Code, Codex, Gemini CLI, OpenCode or another ACP agent. Receipts need none. |

## Install

Each release on [GitHub Releases](https://github.com/isacssw/skiller/releases) has these downloads, and one
`SHA256SUMS` to check them against. Alphas are marked pre-release. Receipts and the reviews came after 0.1.0-alpha.1:
until the next release, [build from source](#build-from-source) to get them.

| Download | For |
|---|---|
| `Skiller-<version>-arm64.dmg` | macOS, Apple silicon |
| `Skiller-<version>-x86_64.AppImage` | Linux, x64 |
| `Skiller-<version>-arm64.AppImage` | Linux, arm64 |

**macOS:** open the `.dmg` and drag Skiller to Applications. The app isn't signed with a Developer ID or notarized, so
macOS blocks the first open: open it once, then choose **System Settings › Privacy & Security › Open Anyway** (on macOS
14 and earlier, right-click the app › **Open**). Or, in Terminal: `xattr -dr com.apple.quarantine /Applications/Skiller.app`.

**Linux:** keep the AppImage in a folder you own, so an update can replace it, then check it and run it:

```bash
mkdir -p ~/Applications && cd ~/Applications
# put Skiller-<version>-x86_64.AppImage (or -arm64; `uname -m` says which) and SHA256SUMS here
sha256sum -c --ignore-missing SHA256SUMS
chmod +x Skiller-*.AppImage && ./Skiller-<version>-x86_64.AppImage
```

It needs FUSE 3 (`fusermount3`, the `fuse3` package, which Ubuntu desktops have), not `libfuse2`. What differs from the
Mac: [docs/linux.md](docs/linux.md).

Or build it from source below. The app checks GitHub Releases and updates itself after a click, on macOS and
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

From a checkout, with Node.js 24 or newer. There is no package to install yet
([docs/releasing.md](docs/releasing.md#publishing-the-command-line)).

```bash
pnpm skiller                          # the last 7 days
pnpm skiller sessions --days 30       # your sessions
pnpm skiller session --last           # one session: prompts, skills loaded, skills missed
pnpm skiller followed <skill>         # did it follow the skill? asks your agent, after a yes
pnpm skiller review                   # what should have loaded a skill? asks your agent, after a yes
pnpm skiller agent                    # which agent those two ask
pnpm skiller card                     # a picture to share
pnpm skiller scan                     # every skill, copy and install
```

Every command takes `--json`: [docs/cli.md](docs/cli.md).

## The app

- **Sessions:** the receipts, and the two reviews, to read and judge.
- **Skills:** every skill of yours, by how often your agents loaded it. Add from GitHub, create, edit, sync across agents, resolve
  drift (one skill, several versions) and clashes (one name, different skills), delete with Undo.
- **Test:** does your agent use it? Six prompts check when the skill loads. Does it do the job? Three tasks, run with
  and without the skill, under a spending cap you approve.
- **Tests:** drafts, results by skill and date, and what you spent.
- **Team:** share skills, review suggested changes and run team evals on a machine you own.

It reads the skills of Claude Code, Codex, Cursor, Antigravity and `~/.agents/skills`. Receipts come from Claude Code
and Codex, the two whose logs it can read.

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

- [docs/cli.md](docs/cli.md): the command line and its JSON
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
