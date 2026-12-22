# The command line

`skiller` runs the same engine as the app, from a checkout (`pnpm skiller <command>`) or from the bundle
`pnpm cli:build` makes (`node dist/npm/skiller.mjs <command>`). `skiller --help` lists the commands. `skiller server` is
in [server.md](server.md).

It reads the session logs Claude Code (`~/.claude/projects`) and Codex (`~/.codex/sessions`) keep, and your skill
folders. It writes only under `~/.skiller` (what it already read, your reviews and verdicts) and the file `skiller card`
makes. `followed` and `review` send what they name to your own agent, after you say yes or with `--yes`; nothing else
sends anything.

## Options

| Option | On | Means |
| --- | --- | --- |
| `--json` | every command | the data below on stdout, nothing else there |
| `--home <dir>` | every command | read another home folder |
| `--days <n>` | `week`, `sessions` (7), `review`, `card` (30) | how far back, 1 to 365 |
| `--last` | `session`, `followed`, `review` | your latest session; for `followed`, the latest that loaded the skill; for `review`, the last review, asking nobody |
| `--current` | `session` | the session the command runs inside: what the agent's shell says (`CLAUDE_CODE_SESSION_ID`, `CODEX_THREAD_ID`), else the newest one of this folder |
| `--session <id>` | `followed` | that session |
| `--yes` | `followed`, `review` | don't ask first |
| `--out <file>`, `--names` | `card` | where to write it (`skiller-card.html`); add the names of your most used skills |

An id is `<agent>:<session id>`; the first characters of the session id, as `skiller sessions` prints them, are enough.
A command that fails prints one sentence on stderr and exits 1. Saying no to a question also exits 1.

## JSON

Fields are added, never renamed or removed without a line in the [changelog](../CHANGELOG.md). Times are ISO 8601 or
null when the log has none. The types are in `src/engine/types.ts` and, for `week` and `card`, `src/cli/`.

| Command | Prints |
| --- | --- |
| `week` | `WeekView`, below |
| `sessions` | `ReceiptsView`: `days`, `sessions` (yours, newest first: `id`, `agent`, `title`, `project`, `startedAt`, `prompts`, `offered`, `loaded`, `unmet`), `totals` |
| `session` | `ReceiptDetail`: one of those, plus `offeredSkills`, `timeline` and `followed` |
| `followed` | `session`, plus `FollowedView`: `skill`, `judge`, `steps` (`instruction`, `result`: `done`, `skipped` or `unclear`, `evidence`, `why`), `skillChanged`, `costUsd` |
| `review`, `right`, `wrong` | `SessionReviewView`: `status`, `misses`, `repeats`, `read`, `verdicts`, `costUsd` |
| `agent` | `AgentSettingsView`: `backend`, `agent`, and `agents` with what is installed |
| `card` | `days`, `used`, `skills`, `sessions`, `names`; writes no file |
| `scan`, `workflow`, `overview` | `ScanResult`, `Workflow`, `Overview` |

`sessions`, `session` and `week` hold what you typed (`title`, `quote`, `timeline`): look before you paste one somewhere.

### `week`

| Field | Means |
| --- | --- |
| `days` | the window |
| `read` | the agents whose logs were read |
| `sessions` | `yours`, `agents` (started by another agent) and `withSkill` (yours that loaded one) |
| `loaded` | per skill: `skill`, `you` and `agents` (sessions that loaded it, by who started them), `yours` (false: it ships with an agent) |
| `unmet` | skills you named that never loaded: `skill`, `quote`, `at`, `why` (`hidden`, `ignored` or `unknown`), `session`, `project`, `sessions` (how many) |
| `skills` | `total` of yours, and how many are `asked`: they load only when you name them |
| `quiet` | your automatic skills no session loaded; never an `asked` one |
| `listing` | the newest list of skills an agent was shown: `skills`, `chars`, `aboutTokens` (characters / 4) and the part that is yours, `yours`, `yourChars`, `yourAboutTokens`; null when no log says |
| `next` | `command` and `why`: what the report suggests |
