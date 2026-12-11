# Skills lifecycle

## Sub-features

- **+ Add skill** (Skills header): From GitHub (fetch at a pinned commit, skills found with a SKILL.md preview, a clash unticked with Compare and a new name, Install for ~/.agents · Claude Code · Codex · Cursor, each agent a switch, every operation under What it writes, skips under Left alone; a clean install closes into the toast with Undo and selects the new skill, a failure stays open with `N failed` and Retry failed) and New skill (name, one line, where it lives: asked once, then a Settings value; opens the in-app editor).
- **Link to all agents · N** (Skills header, while an agent misses some): one switch per agent with how many skills and its folder, Paths for each link, a clash it skips with the reason; `Add N links` closes into the toast with Undo.
- **Detail drawer**: Source, then Content (SKILL.md, Edit with live frontmatter checks and Preview, Save… with changed files and workflows; Save draft and Apply locally for an imported skill; Open in with ▾ for the app, then the changed files once one changes), Installs (state per agent: linked, copied, source here, via another folder, missing with Install, drifted with Resolve; Remove on a link or copy, run at once with Undo in the toast; a hint where there is neither; copies; drift diff and Resolve drift; Name clash and Resolve clash; Delete…), Check (Does your agent use it?, then Deep check), Map (a skill that calls others), History.
- **Delete**: one dialog, Delete everywhere (every agent stops loading it; its files, any skill's, go to the Trash) versus Remove from agents (its files stay), every path, a source in a git repo and the skills that break, then it closes into a toast with Undo.
- **Settings**: New skills (the folder).

## How to get to it (user POV)

Skills › **+ Add skill** or **Link to all agents**; Skills › a row › the drawer's tabs and buttons. Undo is on the toast after an action (12 s).

## Driving it with control-skiller

`journeys/skills.mjs` on the fixture home. It builds a git repo in `<run>/home/remote/skills` (`makeSkillRepo`) and maps `https://github.com/example/skills` to it in `~/.skiller/git-mirrors.json` (`mirrorRepo`), so Fetch never goes online. Open in writes `<app id>\t<folder>` to `<run>/opened.log` (`SKILLER_OPEN_STUB`), and lists the apps in `SKILLER_EDITORS` (cursor, vscode, zed, terminal, ghostty; `VERIFY_EDITORS` overrides), never the ones on this Mac. The Trash is `<run>/home/.Trash`. Handles: dialogs `Add skill` (`add-plan`), `Link to all agents`, `Resolve drift`, `Resolve clash`, `Delete` (`delete-confirm`), and the plan dialog (named after the plan; it closes when the run is clean); `[data-testid="plan-target"][data-target="<Codex|Claude Code|~/.agents|Cursor|Source>"]` with `data-status` planned · done · failed (only shown after a failure), `plan-left-alone`; `found-skill[data-name]`; `install-row[data-dest]` with `install-state`; `fm-check[data-ok]`; `open-in` (▾ is `More apps`, the menu `Open in` with `menuitem`s), `opened-in`, `editor-changes`; `history-entry`; the `Toast` status with `Undo` and `Dismiss`.

## Gotchas

- The toast sits over the bottom of the list: dismiss it before clicking a low row.
- A partial failure is made with `chmod 555 ~/.codex/skills`; put it back before Retry failed.
- `SKILLER_HOME` that isn't the account's home uses `<home>/.Trash`; the real home uses the macOS Trash.
