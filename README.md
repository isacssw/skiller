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
  Judged by Scripted agent.

Fix   Make that step harder to miss in its SKILL.md. In the app, this session
      has "Make the skill clearer": your agent proposes the edit.
Share skiller card --followed ship --session aa000007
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
  Claude Code couldn't see deslop: it isn't installed there.
  "now run the deslop skill on the diff before you commit"
  Claude Code saw architect and didn't load it. Type /architect to force it.
  "use the architect skill to plan the store split"

3 of your skills never loaded in 7 days. Their descriptions cost about 65 tokens
in every session:
  principle-laziness-protocol  about 32 tokens
  orphan                       about 17 tokens
  handoff                      about 15 tokens

Next  skiller session aa000001  where deslop was asked for
```

<sub>Both are what the commands print on the made-up home folder the tests use. The judge there is a scripted agent;
yours is the coding agent you pick.</sub>

## Try it on your own sessions

With Node.js 24 or newer, and nothing to install:

```bash
git clone https://github.com/isacssw/skiller.git && cd skiller
alias skiller="node '$PWD/src/cli.ts'"
skiller
```

That reads the logs on your computer and sends nothing. The alias lasts until you close the terminal.

There is an app too, for the Mac and Linux, in **alpha**: [install it](#install).

<p align="center"><img src="assets/readme/sessions.png" alt="The Sessions screen: 6 of 11 sessions used a skill, two that need a look, and one session open where the agent skipped 1 of a skill's 4 instructions" width="900"></p>

## From a miss to a fix

1. **Receipt.** For each session: the skills your agent was shown, the ones it loaded and how, and the ones you asked
   for by name and never got, with why and what to do about it. `skiller session --last`
2. **Followed?** Your agent reads the session against the skill and marks each instruction done, skipped or unclear. A
   "done" needs a line of the session, word for word, that Skiller finds in the log; without one it is unclear.
   `skiller followed <skill>`
3. **Review.** Your agent reads the prompts you typed and finds the ones that should have loaded a skill, and the
   requests you keep repeating that no skill covers. Skiller drops a finding whose quote isn't in the log, and one you
   mark wrong never comes back. `skiller review`
4. **Fix.** In the app, a missed prompt goes into the skill's own test. Your agent proposes an edit, you review it, and
   the test runs again: before → after.

To ask inside your agent instead ("did you follow tdd?"), give it
[`skills/skill-receipts`](skills/skill-receipts/SKILL.md). Every command, and its `--json`: [docs/cli.md](docs/cli.md).

## What it reads, and what leaves

- **It reads** your skill folders and the logs in `~/.claude/projects` and `~/.codex/sessions`. It writes only under
  `~/.skiller`, and to your skills when you ask it to in the app.
- **Receipts never leave your computer.** From the logs Skiller keeps three files, which only you can read: what each log
  said, without your prompts; when each skill last loaded; and the reviews, which hold the prompts and lines they quote.
  [What is in each](docs/cli.md#what-skiller-keeps).
- **`followed` and `review` ask your own agent,** under your own sign-in. They say which agent will read what, and send
  nothing until you say yes. What looks like a password or key is taken out first, which can miss one.
- **That agent runs in a sandbox** that can't read the files in your home folder. One choice is outside it: T3 Code, an
  app that runs coding agents on a server of its own. If you pick it, Skiller can't hold the agent to read-only or
  stop it. The sandbox is the Mac's, so on Linux T3 Code is the only choice for now.
- **Tests** run your agent too, when you press Run, under a spending cap.
- **Skiller itself reaches** only GitHub (adding a skill, checking for updates) and a team server you pair with.
- **`skiller card`** makes a picture to share with numbers only; `--names` adds the names of skills. With
  `--followed <skill>` it shows how many of that skill's rules your agent followed and the first it skipped, and tells you
  every word before it writes the file. Neither holds a project or a path.

## How it differs

Claude Code's `/skill-doctor` reports how often its skills are used and what they cost in context. Skill managers
install skills and keep them in sync. Skiller does some of both, and starts from another question: what happened in
your own sessions, in Claude Code and Codex together. What you asked for and didn't get, whether the skill was followed,
and whether an edit fixed it.

Two things it is careful about: sessions your agents start are counted, but never as yours, and a skill that loads only
when you name it (`disable-model-invocation: true`) is never called unused.

## Install

Take the file for your computer from [GitHub Releases](https://github.com/isacssw/skiller/releases). What is above came
after 0.1.0-alpha.1: until the next release, [build the app](docs/releasing.md) to get it there.

- **Mac with Apple silicon:** open the `.dmg` and drag Skiller to Applications. It isn't signed with a Developer ID, so
  macOS blocks the first open: open it once, then choose **System Settings › Privacy & Security › Open Anyway**.
- **Linux, x64 or arm64:** make the AppImage executable and run it. [docs/linux.md](docs/linux.md) has the steps, and
  what differs from the Mac: tests don't run there yet.

The app also ranks your skills by use; adds, edits and syncs them across Claude Code, Codex, Cursor, Antigravity and
`~/.agents/skills`; and tests whether a skill loads when it should and does its job. A team can share skills and test
them on a machine of its own: [docs/server.md](docs/server.md).

## Contributing and security

Bug reports and bug fixes are welcome; [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the rules. Report
vulnerabilities privately: [SECURITY.md](SECURITY.md). Everyone taking part follows the
[Code of Conduct](CODE_OF_CONDUCT.md). What it is for, and what comes next: [docs/product](docs/product/goals.md).

The sample workflow in the tests is modelled on `bald-mode` from [isacstack](https://github.com/isacssw/isacstack), a
public skill collection.

[MIT](LICENSE) license.
