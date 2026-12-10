# Skill map

## Sub-features

- Summary line: skill, copy, drift and no-source counts.
- Table: one row per skill, with copies, agents, source, and `DRIFT`, `STALE LOCK`, `NO SOURCE` flags.
- Filters: search, agent, drift only, include plugin, system and catalog skills (off by default).
- Detail aside: source, stale-lock note, each copy with hash and installs, and a drift diff between two versions.
- Rescan button in the sidebar.

## How to get to it (user POV)

Open Skiller: Skills is the start screen (or ⌘K to a skill). Click a row for its detail; it opens on Content, with Check, Map (a skill that calls others), Installs and History. A focused list shows `Showing: …` with a ✕ (`Show all skills`).

## Driving it with control-skiller

`journeys/skill-map.mjs` on the fixture home. `journeys/real-home.mjs` with `VERIFY_REAL_HOME=1` for real data. End states: rows and flags visible, `copy` cards counted in the detail, `- Version one.` and `+ Version two.` in the `Drift diff`.

## Gotchas

- Plugin skills are hidden until **Include plugin, system and catalog skills** is checked, so `figma-use` is absent at first.
- In a scratch home under `/tmp`, real paths start with `/private/tmp`.
