# Skills home and shell

## Sub-features

- Summary line under the title: how many of yours, and the window the uses come from (`8 of yours · last 30 days`), drifted in blood.
- The strip: **Used** (skills your agents loaded in the last 30 days), **Quiet** (none did; blood when > 0), **Checked** (skills with a "Does it fire?" score). Each is a filter. Used and Quiet show only when there are Claude Code or Codex session logs to read; the ⓘ says where the numbers come from. The Inbox button sits on the strip while something waits on you.
- Rows ranked by use, with a **Used** cell (`3×` or `quiet`) and a **Check** cell (`4/6`, `6/6 ▲`).
- `Sync N missing links` beside Add skill while an agent misses some of yours.
- Shell: the sidebar has Skills only, Settings in the footer, the Team tile once a team is connected (Connect is in Settings › Team), ⌘K quick jump (Skills, Settings and every skill), last-scanned time and Rescan, version and updates.
- Views that open from a skill, with a back bar: its map (Map tab), its deep checks (Check tab), the Inbox (the strip).

## How to get to it (user POV)

Open Skiller: Skills is the first screen. ⌘K anywhere opens quick jump.

## Driving it with control-skiller

`journeys/home.mjs`. Fixture home: 8 of yours; Used 4 (bald-mode 4×, architect 3×, tdd 2×, grill-me 1×), Quiet 4 (deslop's one use was 40 days ago). Large library (`makeLargeLibrary(home, 400)`, no logs): `400 of yours · 16 drifted`, no Used or Quiet. Empty home: "No skills yet. + Add skill brings one from GitHub, or makes a new one."

## Gotchas

- Uses come from `~/.claude/projects/*/*.jsonl` and `~/.codex/sessions/**.jsonl` (`src/core/usage.ts`); one session counts once. Rough and read-only, and said so.
- The same counts come from `node src/cli.ts overview --home <dir>` for reach and drift.
