# Overview and shell

## Sub-features

- Summary line under the title: skill count and how many need you (untested never counts).
- Tiles: **Skills** (total; private · shared · team), **Evidence** (tested; pass · fail · stale · untested), **Reach** (your skills every agent you use can load, out of all; gaps).
- **Needs you**: at most 5 rows in order failing, drift or clash, inbox, team updates, one grouped untested row; `and N more` below. Each row's button opens Skills focused on that skill (Evals for untested).
- **Agent coverage**: one bar per agent found on the Mac (Claude Code reads `~/.claude/skills`; Codex reads `~/.codex/skills` and `~/.agents/skills`). Cursor shows "not checked" until its user folder is known. A bar with gaps opens Skills on those gaps.
- **Workflows** strip: empty state until evals run.
- First launch (no skills): what was scanned.
- Shell: sidebar places Overview · Skills · Workflows · Evals · Inbox (count when > 0), Team tile (`Connect` explains team mode arrives later), Settings (agent folders read), ⌘K quick jump (screens, skills, workflows), last-scanned time and Rescan, version and updates.

## How to get to it (user POV)

Open Skiller: the Overview is the first screen. ⌘K anywhere opens quick jump.

## Driving it with control-skiller

`journeys/overview.mjs`. Fixture home numbers: 8 skills (all private), 8 untested, reach 7/8 (Codex lacks the claude.ai `skill-creator`), Needs you = `skill-creator` clash + "8 skills have no eval yet". Large library (`makeLargeLibrary(home, 400)`): 400 skills, reach 360/400 with 40 gaps in Claude Code, 16 drifted, 5 rows and `and 12 more`. Empty home: "No skills found on this Mac yet."

## Gotchas

- The same numbers come from `node src/cli.ts overview --home <dir>`; check there first when a tile looks wrong.
- Codex ships its own `skill-creator`; it is a different skill (a clash), so it doesn't fill the Codex gap.
- Nav buttons fade over 150 ms (`transition-colors`); a screenshot right after a click can catch the fade.
