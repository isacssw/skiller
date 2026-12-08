# Skiller: goals and features (draft)

> **Draft for the grilling session.** This collects what is already decided and lists what is still open. It does not settle the open questions, and no work on new slices starts from it.

## What Skiller is

"Skiller is the place where you map your skills and make them killer skills."

A skill is a `SKILL.md` folder that a coding agent loads (Claude Code, Codex, Cursor and others). A **workflow** is an entry router skill plus the skills it calls, and when and how it calls each one. One skill can sit in several workflows.

Skiller is a macOS app, built like Serra (Electron, React, TypeScript, pnpm, an arm64 `.dmg`).

## Who it's for

The maintainer first: someone with many skills spread across several agents, who builds workflows from them and wants to know they work. Who else it is for is an open question (below).

## The five jobs, and the views each needs

| Job | What it means | Views it needs |
| --- | --- | --- |
| **Visualise** | See every skill and every workflow. | Skill map (list, detail, drift diff). Workflow map (entry, called skills, docs, how each call is written). |
| **Add** | Paste a GitHub URL; Skiller installs the skill into each local agent. | Add sheet: URL, the skills found in it, which agents get them. |
| **Manage** | Look after installed skills; create new ones in the app. | Create-skill form; skill detail actions (to be decided). |
| **Create workflows** | Build a visual map: an entry router skill, the connected skills, when and how each is called. | Workflow editor on the map. |
| **Improve** | Make skills better through evals. | Eval runs per skill, with before and after scores. |

The maintainer's pains, in order: mapping skills, mapping workflows, then creating workflows and improving them through evals.

## What slice 1 already does (visualise)

- **Skill map:** every skill in `~/.agents`, Claude Code, Codex and Cursor, its copies, the agents that load each, where it came from, and drift between copies, with a line diff. Flags: DRIFT, CLASH, STALE LOCK, NO SOURCE.
- **Workflow map:** pick an entry skill (bald-mode by default) and see the playbooks, docs and skills it pulls in, each call's kind (bold name, listed title, code span, file path, link), and the line where it is written. Missing files show as gone.
- **Read-only:** slice 1 never writes to a scanned folder. Proven by a test and by the `verify-skiller` drives.
- **Foundation (this branch):** the chosen icon, the restyle, an arm64 `.dmg`, in-app updates and Serra's repo basics.

## Next slices, in order

| # | Slice | Done when |
| --- | --- | --- |
| 1 | **Visualise** | Done. The skill map and the bald-mode workflow map pass `verify-skiller`. |
| 2 | **Add and manage** | Pasting a GitHub URL installs a chosen skill into each local agent, and it shows in the skill map with its source. A skill can be created in the app. Each one is proven by a `verify-skiller` drive against a fake home. What "manage" covers beyond that (update, uninstall) is open. |
| 3 | **Create workflows** | A user can make a new workflow as a visual map (an entry router skill plus connected skills, with when and how each is called), and one skill can sit in two workflows at once. Where the workflow is stored is open (question 3). Proven by a drive. |
| 4 | **Improve with evals** | A skill's evals show whether a change made it better. What is measured is open (question 4). |

## Open questions for the grilling session

1. **Who else is it for?** Only the maintainer, people who use isacstack, or anyone with agent skills? This decides how much setup and onboarding slice 2 needs.
2. **Which problem matters most to solve first in slice 2: adding, or managing?** The maintainer's pain list puts mapping first and creation later; slice 2 bundles add, update, uninstall and create.
3. **What does "a workflow" store, and where?** Is the router `SKILL.md` the single source of truth, or does Skiller keep its own overlay (when and how a skill is called) beside it?
4. **What counts as "killer"?** What does a good skill look like (fires when it should, eval score, fewer tokens), and so what does slice 4 measure?
5. **Where do new skills live by default:** isacstack, or a new private repo? (Also in docs/design/v0.md.)
