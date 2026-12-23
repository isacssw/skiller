# Calls and installed copies

## Sub-features

- The Skill tab's `Calls` chips (`skill-calls`): the skills a skill calls, installed ones first (each a button that opens it), then each one that is not installed as a dashed `<name> (missing)`. No row for a skill that calls nothing. `Called by` (`called-by`) works the same way. History is in Agents › Details.
- Skills list: one row per skill with flags (`source changed`, `duplicate name`); Filters › No source and Drift filters.
- Agents tab: source (owner/repo), each copy with its installs, a drift diff between two versions, the name clash.
- Skills that came with a tool: off until Settings › Folders turns them on, then `Whose` (`Yours N`, `From tools N`), grouped under `Came with <agent> · N`, read-only.

## How to get to it (user POV)

Skills is the start screen (or ⌘K to a skill). Click a row: the drawer opens on Skill, with Test and Agents beside it.

## Driving it with control-skiller

`journeys/calls.mjs` on the fixture home: bald-mode's line reads `Calls: architect, deslop, tdd, principle-laziness-protocol, why, ghost (missing), unslop (missing)`. `journeys/real-home.mjs` with `VERIFY_REAL_HOME=1` for real data, read-only.

## Gotchas

- Skills that came with a tool are hidden until Settings › Folders turns them on, so `figma-use` is absent at first.
- In a scratch home under `/tmp`, real paths start with `/private/tmp`.
