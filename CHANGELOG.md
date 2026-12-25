# Changelog

Skiller follows [Semantic Versioning](https://semver.org) once it reaches 1.0. Add a line under `## Unreleased` in each change a user would notice; `node scripts/release.ts prepare <version>` dates the section (docs/releasing.md).

## Unreleased

- Skiller opens in under a second with hundreds of skills, even when they live in a git repository (it was about 7 seconds with 600), and remembers which session logs it already read.
- Sessions and `skiller week` are quicker with a large library: with 600 skills and 1,000 sessions, 0.9 seconds where it took 2.4.
- Finished test runs take far less memory: Skiller no longer keeps every step of every try.
- Cancelling a review or a check just as its agent starts no longer leaves a second agent running.
- "Draft again" on a work test ends the agent whose draft didn't read; it used to keep running.
- A check that reached its spend limit before trying every prompt says "Incomplete" instead of showing a low score, past checks too.
- What the judges of a deep check cost now counts in its spend and towards its limit, so a run can cost more on screen and stop sooner. Past runs keep the lower figure they were saved with.
- Undo after Apply locally brings your draft back, and Cancel on the Save preview keeps what you typed.
- An agent or command that quits before it reads its input shows its error instead of taking Skiller down.
- Renaming a skill keeps its text exactly, also with `$&` in it, and a letter split across two chunks of output is no longer garbled.
- A QA proof that holds no longer says "but not 0 failing".
- Smoother with large libraries: the Skills list, opening a skill, search and switching screens do far less work.
- Adding from GitHub refuses a folder outside the repository and leaves nothing behind when a fetch fails.
- Team: "team tests" replaces "deep checks", and the offline note is shorter.
- Settings and the live views recover from a failed read instead of staying blank, and a link inside the app opens in your browser instead of replacing the window.
- Skiller moves like it means it: a blade-swipe reveal when a test you watched lands its score, numbers that count up, a drawer that glides in on a spring, and a list that arrives row by row. Four themes in Settings › General (Slasher, Final Girl, Creature, Midnight), each WCAG AA. Reduce motion turns the motion off.
- Sessions is the first screen: how many of your sessions used a skill, which ones asked for a skill that never loaded and why, and each session's receipt. Your agent can check whether a session followed a skill, step by step with quotes, and find prompts that should have loaded one. The keys are now ⌘1 Sessions, ⌘2 Skills, ⌘3 Tests and ⌘4 Inbox.
- "Did it follow the skill?" judges a session against the skill's text as that session loaded it, reads long sessions almost whole, keeps the earlier answer when you check again, and marks the session's row with how many steps were skipped. Cancel stops only the check you cancel.
- When a skill you asked for never loaded, Sessions offers the fix beside it: add it to that agent, or, for a skill that loads only when you type its command, "Let the agent load it by itself", which shows the change first and has Undo.
- Skills counts Used, Not used and Tested, and says "source changed" when a copy no longer comes from where it was installed.
- Counts are true: a skill an agent opens with a shell command (`cat …/SKILL.md`) now counts, and your sessions are told apart from the ones your agents start.
- A skill that loads only when you name it (`disable-model-invocation: true`) reads "when asked", not unused (an unused one says when it was last used), and is tested on whether it does its job. So does a skill only Codex has, with `allow_implicit_invocation: false` in its `agents/openai.yaml`.
- `skiller` on its own now answers a question: did your agent use your skills this week? It shows how many sessions used one, which skills loaded (in your sessions and your agents'), what you asked for by name and never got, why and what to do about it ("Codex couldn't see deslop: it isn't installed there."), and the skills nothing loaded, with what their descriptions cost each session. It fits a screen, and ends in one step worth doing.
- `skiller sessions` and `skiller session <id | --last | --current>` show the receipt of a session: its prompts, the skills that loaded and how, and the ones you asked for that didn't. For a skill its agent doesn't have, it prints the command that links it.
- `skiller followed <skill>` and `skiller review` ask your own agent whether a session followed a skill, and which prompts should have loaded one. Each says first what it will read and waits for a yes. `skiller right` and `skiller wrong` judge what it found.
- A session opens by its id for as long as its log is on disk, and a skill nothing loaded lately says when it last did, up to a year back.
- A project's or a plugin's skill with the name of one of yours is counted apart from it, and Skiller's own agent turns never count as sessions of yours.
- Ctrl-C on `followed` or `review` says what still runs and where, and nothing in a log, a file name or an answer can act on your terminal.
- `skiller card` makes a picture to share: how many of your skills got used. Numbers only, unless you add `--names`.
- `skiller card --followed <skill>` makes one of the last "did it follow the skill?" answer: how many rules your agent skipped, and the first of them. `--quote` adds the line that shows it. It says every word of the picture before it writes the file, and leaves out paths and your project's name.
- Skiller hears more ways to ask for a skill ("run deslop on this", "use the tdd and unslop skills"), and no longer takes "run the pdf skill tests" or a report from another agent for one.
- "Did it follow the skill?" judges only the text that session was shown, or says that it read today's. An instruction whose moment never came isn't counted, and an answer where nothing in the skill came up says so.
- Cancel and Ctrl-C stop an agent that hangs while it starts.
- Passwords and keys taken out of what your agent reads: `password: must be 8 characters`, `password == null` and names such as `pk_user_id` now stay, and a password that code compares with goes.
- Every command takes `--json`, documented in docs/cli.md, and an unknown command says so in one sentence.
- The `skill-receipts` skill (`skills/skill-receipts`) lets you ask inside your agent "did you follow this skill?" and get an answer from the log, with quotes.
- Line numbers in a diff and the key hint on the tour's button are easier to read: they were faded below WCAG AA.

## 0.1.0-alpha.1 (2026-12-14)

Skiller's first alpha. Skiller shows which of your agent skills your agents actually use, checks that each one loads when it should, and helps you improve it with a before → after. It reads the skills of Claude Code, Codex, Cursor and `~/.agents`, and runs tests in a sandbox on your Mac with the agent you already use.

**What's in this alpha**

- **Skills:** every skill of yours, ranked by how often Claude Code and Codex loaded it in the last 30 days, with the quiet ones counted. Add from GitHub, create, edit, link to every agent, fix drift and same-name clashes, and delete with Undo.
- **Test, quick:** "Does your agent use it?" sends your agent 3 requests the skill is for and 3 it isn't, in a sandbox, and reads "4/6 right". Fix it proposes an edit to the skill; Apply re-tests at once.
- **Test, deep:** "Does it do the job?" drafts three tasks with what counts as done, runs them with and without the skill under a cost cap you approve, and compares runs ("2/3 done · vs last run ▲ +1").
- **Tests:** drafts, every result by skill and date, and what you spent.
- **Agent chat:** talk to the agent that drafts tasks and fixes skills, with its work shown as it goes.
- **Team (early):** `skiller server` hosts a team on a machine you run; pair a Mac, share skills, review suggested changes, and run team evals on the server.
- **A first-launch tour** that connects your agent and checks your most used skill.
- **In-app updates:** Skiller checks GitHub Releases, downloads a newer alpha on a click, checks it against `SHA256SUMS` and installs it with a restart.
- **Downloads:** a Mac `.dmg` for Apple silicon, and an AppImage for Linux x64 and arm64.

**Opening it on a Mac.** The app is not signed with an Apple Developer ID or notarized yet, so macOS blocks the first open. Drag Skiller to Applications, open it once, then choose **System Settings › Privacy & Security › Open Anyway** (on macOS 14 and earlier, right-click the app › **Open**). Or, in Terminal: `xattr -dr com.apple.quarantine /Applications/Skiller.app`.

**Known gaps**

- Not signed or notarized on macOS; the AppImages are unsigned. `SHA256SUMS` on the release is the check.
- Macs with Intel chips have no build; build from source.
- On Linux, tests don't run trials yet: they need macOS's `sandbox-exec`.
- Tests run a real agent and cost money on your agent's account; the cap is shown before each run.
- The team server is early: no hosted option, pair by hand.
- Updates have been tested only with fakes until the next alpha is out; this is the first real release.
