# Skills lifecycle

## Sub-features

- **+ Add skill** (Skills header): From GitHub (fetch at a pinned commit, skills found with a SKILL.md preview, a clash unticked with Compare and a new name, Install for ~/.agents · Claude Code · Codex · Cursor, a live preview of every operation, result per agent with Retry failed, then the new skill is selected) and New skill (name, one line, where it lives: asked once, then a Settings value; opens the in-app editor).
- **Sync N missing** (Skills header, while an agent misses some): previews each link, says why a clash is skipped, result per target.
- **Detail drawer**: Source, then Content (SKILL.md, Edit with live frontmatter checks and Preview, Save… with changed files and workflows; Save draft and Apply locally for an imported skill; Open in with ▾ for the app, then the changed files once one changes), Installs (state per agent: linked, copied, source here, via another folder, missing with Install, drifted with Resolve, FOREIGN with instructions; copies; drift diff and Resolve drift; Name clash and Resolve clash; Delete…), Check (Does it fire?, then Deep check), Map (a skill that calls others), History.
- **Delete**: Remove Skiller's installs versus Move the source to the Trash (only a source Skiller made), every path and the workflows that use it, then a toast with Undo.
- **Settings**: New skills (the folder).

## How to get to it (user POV)

Skills › **+ Add skill** or **Sync N missing**; Skills › a row › the drawer's tabs and buttons. Undo is on the toast after an action (12 s).

## Driving it with control-skiller

`journeys/skills.mjs` on the fixture home. It builds a git repo in `<run>/home/remote/skills` (`makeSkillRepo`) and maps `https://github.com/example/skills` to it in `~/.skiller/git-mirrors.json` (`mirrorRepo`), so Fetch never goes online. Open in writes `<app id>\t<folder>` to `<run>/opened.log` (`SKILLER_OPEN_STUB`), and lists the apps in `SKILLER_EDITORS` (cursor, vscode, zed, terminal, ghostty; `VERIFY_EDITORS` overrides), never the ones on this Mac. The Trash is `<run>/home/.Trash`. Handles: dialogs `Add skill`, `Resolve drift`, `Resolve clash`, `Delete`, and the plan dialog (named after the plan); `[data-testid="plan-target"][data-target="<Codex|Claude Code|~/.agents|Cursor|Source>"]` with `data-status` planned · done · failed · skipped; `found-skill[data-name]`; `install-row[data-dest]` with `install-state`; `fm-check[data-ok]`; `open-in` (▾ is `More apps`, the menu `Open in` with `menuitem`s), `opened-in`, `editor-changes`; `history-entry`; the `Toast` status with `Undo` and `Dismiss`.

## Gotchas

- The toast sits over the bottom of the list: dismiss it before clicking a low row.
- A partial failure is made with `chmod 555 ~/.codex/skills`; put it back before Retry failed.
- `SKILLER_HOME` that isn't the account's home uses `<home>/.Trash`; the real home uses the macOS Trash.
