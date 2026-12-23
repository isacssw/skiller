# Skills list and shell

## Sub-features

- Summary line under the title: how many of yours (`8 of yours`), drifted in blood. The Used tile's ⓘ names the window and the logs.
- The strip: **Used** (skills your agents loaded in the last 30 days), **Not used** (none did, though an agent may load it by itself), **Tested** (skills with a "Does your agent use it?" score). Each is a filter. Used and Not used show only when there are Claude Code or Codex session logs to read; the ⓘ says where the numbers come from. The Inbox button sits on the strip when connected to a team with pending items.
- Rows ranked by use, with a **Used** cell (`3×`, `not used`, or `when asked` for a skill that loads only when named; its hover splits your sessions and your agents', or says when it was last used and what its description costs every session) and a **Test** cell (`4/6`, `6/6 ▲`).
- `Add N skills to Codex` (or `to 2 agents`) beside Add skill while an agent misses some of yours: a dialog with a switch per agent, its folder and `Paths`, then `Add N links`, which closes into the toast with Undo.
- Shell: the sidebar has Sessions, Skills and Tests, Settings in the footer, the Team tile once a team is connected (Connect is in Settings › Team), ⌘K quick jump (Sessions, Skills, Tests, Settings and every skill), `Skills checked N min ago` and Rescan (its hover lists the folders it reads), the update notice card over the footer (`journeys/updates.mjs`), version.
- Open a skill to see its calls, test it or manage its installs.

## How to get to it (user POV)

Open Skiller and pick Skills, or press ⌘2; with no session logs Skills is the first screen. ⌘K anywhere opens quick jump.

## Driving it with control-skiller

`journeys/home.mjs`. Fixture home: 8 of yours; Used 4 (bald-mode 4×, architect 3×, tdd 2×, grill-me 1×), Not used 4 (deslop's one use was 40 days ago). Large library (`makeLargeLibrary(home, 400)`, no logs): `400 of yours · 16 drifted`, no Used or Not used. Empty home: "No skills yet. + Add skill brings one from GitHub, or makes a new one."

## Gotchas

- Uses come from `~/.claude/projects/*/*.jsonl` and `~/.codex/sessions/**.jsonl` (`src/core/sessions.ts`); one session counts once. Rough and read-only, and said so.
- The same counts come from `node src/cli.ts overview --home <dir>` for reach and drift.
