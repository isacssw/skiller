# The command line

`skiller` runs the same engine as the app, from a checkout (`pnpm skiller <command>`) or from the bundle
`pnpm cli:build` makes (`node dist/npm/skiller.mjs <command>`). `skiller --help` lists the commands. `skiller server` is
in [server.md](server.md).

It reads the session logs Claude Code (`~/.claude/projects`) and Codex (`~/.codex/sessions`) keep, and your skill
folders. It writes only under `~/.skiller` ([what is in it](#what-skiller-keeps)) and the file `skiller card` makes.
`followed` and `review` send what they name to your own agent, after you say yes or with `--yes`; nothing else sends
anything.

A report ends in `Next`, the one thing worth doing about what it showed, or in nothing. No line is wider than 80 columns.

## Options

| Option | On | Means |
| --- | --- | --- |
| `--json` | every command | the data below on stdout, nothing else there |
| `--home <dir>` | every command | read another home folder |
| `--days <n>` | `week`, `sessions` (7), `review`, `card` (30) | how far back, 1 to 365 |
| `--last` | `session`, `followed`, `review` | your latest session; for `followed`, the latest that loaded the skill; for `review`, the last review, asking nobody |
| `--current` | `session` | the session the command runs inside: what the agent's shell says (`CLAUDE_CODE_SESSION_ID`, `CODEX_THREAD_ID`), else the newest one of this folder |
| `--session <id>` | `followed`, `card --followed` | that session |
| `--yes` | `followed`, `review` | don't ask first |
| `--out <file>`, `--names` | `card` | where to write it (`skiller-card.html`); add the names of your most used skills |
| `--followed <skill>` | `card` | show the last answer about that skill instead: how many of its rules were followed or skipped, and the first one skipped. It asks no agent, and says every word of the picture before it writes the file. Paths and the project's name are taken out |
| `--quote` | `card --followed` | add the line of the session that shows the skip |

An id is `<agent>:<session id>`; the first characters of the session id, as `skiller sessions` prints them, are enough.
A session opens for as long as its log is on disk, however old; `followed` without `--session` looks back 30 days.
A command that fails prints one sentence on stderr and exits 1. Saying no to a question also exits 1.

Ctrl-C while an agent reads stops that agent. Two go on, and the command says so: a turn in T3 Code, which only T3 Code
can stop, and a check or review that another Skiller (the app, another terminal) started.

Control characters in a log, a file name or an answer never reach your terminal; `--json` escapes them.

## JSON

Fields are added, never renamed or removed without a line in the [changelog](../CHANGELOG.md). Times are ISO 8601 or
null when the log has none. The types are in `src/engine/types.ts` and, for `week` and `card`, `src/cli/`.

| Command | Prints |
| --- | --- |
| `week` | `WeekView`, below |
| `sessions` | `ReceiptsView`: `days`, `sessions` (yours, newest first: `id`, `agent`, `title`, `project`, `startedAt`, `prompts`, `offered`, `loaded`, `unmet`; the last two only for the days asked for), `totals` |
| `session` | `ReceiptDetail`: one of those, from start to end, plus `offeredSkills`, `timeline` and `followed` |
| `followed` | `session`, plus `FollowedView`: `skill`, `judge`, `steps` (`instruction`, `result`: `done`, `skipped` or `unclear`, `evidence`, `why`), `status`, `error`, `skillChanged` (the skill today is not the one it was judged on), `judgedOn` (`today`: the log holds no copy of the text the session loaded, and it changed since), `costUsd` (null: the agent didn't say). `done` with no `steps`: nothing in the skill came up in that session |
| `review`, `right`, `wrong` | `SessionReviewView`: `status`, `misses`, `repeats`, `read`, `verdicts`, `costUsd` |
| `agent` | `AgentSettingsView`: `backend`, `agent`, and `agents` with what is installed |
| `card` | `days`, `used`, `skills`, `sessions`, `names`; writes no file |
| `card --followed` | `skill`, `done`, `skipped`, `rules` (how many in all), `rule`, `quote`, `judge`; writes no file |
| `scan`, `workflow`, `overview` | `ScanResult`, `Workflow`, `Overview` |

`sessions`, `session` and `week` hold what you typed (`title`, `quote`, `timeline`): look before you paste one somewhere.

An `unmet` skill is one you asked for by name that the session never loaded. `why` is what the log says: `hidden` (the
agent wasn't shown it), `ignored` (it was, and didn't load it) or `unknown`. `fix` is what gets it loaded next time:

| `fix` | Do |
| --- | --- |
| `install` | that session's agent doesn't have the skill: install it there |
| `asked-only` | it loads only when you type its command, `/name` (`$name` in Codex): type that |
| `say-command` | it was shown and not loaded: type its command to force it |
| `none` | Skiller can't tell |

### `week`

| Field | Means |
| --- | --- |
| `days` | the window |
| `read` | the agents whose logs were read |
| `sessions` | `yours`, `agents` (started by another agent) and `withSkill` (yours that loaded one) |
| `loaded` | per skill: `skill`, `you` and `agents` (sessions that loaded it, by who started them), `yours` (false: it ships with an agent), `from` (`project` or `plugin`: not the skill of that name in your home; `agents` is 0 for these, because only your own sessions are looked at for them) |
| `unmet` | skills you named that never loaded: `skill`, `quote`, `at`, `why` and `fix` (above), `session`, `agent` and `agentLabel` (whose session), `project`, `sessions` (how many) |
| `skills` | `total` of yours, and how many are `asked`: they load only when you name them |
| `quiet` | your automatic skills that no session loaded and you didn't ask for by name (those are in `unmet`); never an `asked` one |
| `quietCost` | what the quiet ones in the newest list cost every session: `aboutTokens`, and `skills` (`skill`, `aboutTokens`), most expensive first; null when no log says |
| `older` | for a skill nothing loaded in the window, when something last did; a year back at most |
| `listing` | the newest list of skills an agent was shown: `skills`, `chars`, `aboutTokens` (characters / 4) and the part that is yours, `yours`, `yourChars`, `yourAboutTokens`; null when no log says |
| `next` | `command` and `why`: what the report suggests |

## What Skiller keeps

Everything is under `~/.skiller`, on your computer. Three files hold something from the session logs, and only you can
read them (mode 600).

| File | Holds |
| --- | --- |
| `session-cache.json` | What each log on disk said, so an unchanged one isn't read again: its path, size and time; the session's id, folder, start, end and who started it; the skills it was shown (with their descriptions), loaded, or opened a file of; a hash of the first prompt's opening words; and where in the log each prompt is. Never a prompt's words. |
| `last-loaded.json` | Each skill's name and when a session last loaded it, for a year. With it, `week` can say "last 3 Oct" after Claude Code has cleaned up the log. |
| `session-review.json` | The last review, your verdicts, and the last 200 `followed` checks. Both quote your sessions: a finding holds the prompt it is about, a check the lines that show each step. What looks like a password or key is taken out. |

The rest is what you set up or make in the app:

- `settings.json`, `agent.json` (the agent you picked), `editor.json`, `onboarding.json`
- `lock.json` (the skills Skiller installed), `sources/`, `cache/` and `drafts/` (skills you add or edit), `history.json`
  and `undo/` (what you changed, and how to take it back), `workflows/`
- `checks/`, `evals/` and `proposals/`: tests, results and proposed edits, with the prompts in them. A missed prompt you
  add to a test is one of these.
- `team/` when you pair with a team server, `server/` when you run one
