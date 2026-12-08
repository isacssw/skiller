---
name: verify-skiller
description: "Launch and drive Skiller (Electron app on Playwright _electron) to prove a change in the real app: doctor, before and after drives with frame video, PASS / FAIL / INCONCLUSIVE. Drives run offline against a seeded fake home, or read-only against the real home with VERIFY_REAL_HOME=1. Use when a task needs proof that Skiller's Overview, shell, skills, workflows, evals or team behave as a user expects."
---

# Verify Skiller

Drive Skiller the way a user does and prove behavior with assertions and video. Every command runs from the repo root:

```bash
node .agents/skills/verify-skiller/control-skiller.mjs --help
```

Run output goes to `/tmp/skiller-<run-id>/`. It is never committed. `RUN_ID` picks the run; without it, commands use this checkout's latest run.

## Launch

```bash
pnpm app:build                                                     # the drive runs the built bundle
node .agents/skills/verify-skiller/control-skiller.mjs doctor --pre   # ffmpeg and sandbox-exec present
node .agents/skills/verify-skiller/control-skiller.mjs launch         # prints: export RUN_ID=<id>
export RUN_ID=<id>
```

- Starts: nothing long-lived. Each drive launches Electron from `package.json` `main` (`app/out/main/index.mjs`) through Playwright `_electron`, a fresh app per drive, and closes it after.
- Packaged app: `--app release/mac-arm64/Skiller.app` (after `pnpm app:package`) launches that app's own executable instead, with its bundle and its packaged `fixtures/`. `doctor --app …` checks the package is newer than the source; each drive asserts `the drive runs the packaged app` (`app.isPackaged`, the executable inside the `.app`) and `report.json` names the app and its version. The team server in the team journeys still runs headless from the checkout (`node src/cli.ts server run`).
- Ready when: the window at `renderer/index.html` shows the Overview, the first screen (`data-testid="overview-summary"`); with `VERIFY_TOUR=1`, the first-launch tour (`data-testid="tour"`, its step in `data-step`).
- Needs: `pnpm install`, `pnpm app:build`, ffmpeg on `PATH`.
- Two instances side by side: yes. Each drive has its own home and Electron profile in its run folder.
- World per drive: a scratch `HOME` at `/tmp/skiller-<run-id>/home`, seeded by `tests/fixture-home.ts` (links into a git repo, a stale installer lock, drifted plugin copies, `.trash` and `.staging` folders, and a small `bald-mode` router). Electron's profile goes to `user-data/` in the run folder. The app scans `SKILLER_HOME`, which points at the scratch home.
- Real data: `VERIFY_REAL_HOME=1` leaves the scratch home empty and points `SKILLER_HOME` at your real home. Skiller only reads; the drive never writes there. Use it for screenshots of your real skills, with `journeys/real-home.mjs`.
- Built-in agent: the seed sets the scripted ACP agent (`fixtures/fake-acp-agent`, `withFakeAgent` in `tests/fixture-home.ts`, 120 ms between steps) in `<run>/home/.skiller/agent.json`. No real agent, model or network. Trials run in Skiller's own `sandbox-exec`, which macOS can't nest, so the offline profile lets `/usr/bin/sandbox-exec` alone run outside it; Skiller's profile is stricter on the network (only the trial's own loopback ports).
- Team server: `journeys/team.mjs` runs `skiller server` on 127.0.0.1 in the drive's sandbox (loopback is allowed already), with its home at `<run>/team-server`, and a second Mac at `<run>/team-ben`; `journeys/team-evals.mjs` uses `<run>/evals-server` (the scripted agent in its workspace) and `<run>/evals-ben`. Each process gets `HOME` set to its own home (`team/harness.mjs`).
- Writes: `journeys/skills.mjs`, `journeys/overview.mjs`, `journeys/evals.mjs`, `journeys/scores.mjs` and `journeys/build-workflow.mjs` write only to the scratch home (evals: suites and runs under `<run>/home/.skiller/evals`; built workflows under `<run>/home/.skiller/workflows`). The app's Trash is `<run>/home/.Trash` and Open in editor is recorded in `<run>/opened.log`, never run.
- Network: offline. Every drive runs inside `sandbox-exec` (loopback and Unix sockets only) and prints `network from the app: refused (EPERM)`. A probe that gets through is INCONCLUSIVE. Skiller needs no network.
- Roles and login: none.

## Doctor

```bash
node .agents/skills/verify-skiller/control-skiller.mjs doctor
```

Run first, and again whenever anything looks off. Every line must say `ok`:

- **Build matches checkout:** `app/out/main/index.mjs` is newer than every file in `src/`, `app/main/` and `app/renderer/`. A `STALE BUILD` line means run `pnpm app:build`.
- **Data ready:** names the home the app will scan (fixture or real).
- **Tools:** ffmpeg for the frame video, sandbox-exec for offline drives.

## Drive

```bash
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/overview.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/skill-map.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/skills.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/workflow-map.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/workflows.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/build-workflow.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/evals.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/scores.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/compare.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/team.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/team-evals.mjs --label after
VERIFY_VIEWPORT=960x600 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/layout.mjs --label after
VERIFY_VIEWPORT=960x600 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/keyboard.mjs --label after
VERIFY_REAL_HOME=1 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/real-home.mjs --label real
node .agents/skills/verify-skiller/control-skiller.mjs snapshot      # ARIA tree, to find handles
node .agents/skills/verify-skiller/control-skiller.mjs screenshot
```

A journey is an ES module:

```js
export default async ({ page, assert, shot }) => {
  await page.getByRole('button', { name: /Workflows/ }).click();
  await assert.visible(page.getByTestId('workflow-summary'), 'the workflow summary shows');
  await shot('workflows');
};
```

- A journey also gets `relaunch()`: it quits the app and starts it again on the same scratch home (no reseed) and returns the new page; the video carries on. Use it to prove what a restart keeps.
- `assert.ok`, `assert.equal`, `assert.visible`, `assert.hidden` give PASS or FAIL. `assert.inconclusive` records a check that could not be made.
- Handles: the sidebar's `Places` navigation and its buttons by name (`Overview`, `Skills`, `Workflows`, `Evals`, `Inbox`); footer buttons `Team: not connected. Connect`, `Settings`, `Quick jump`, `Rescan`; the `Quick jump` dialog with its `Jump to` field (or press `Meta+k`); Overview regions `Skills`, `Evidence`, `Reach`, `Needs you`, `Agent coverage`, `Workflows` and test ids `overview-summary`, `tile-<skills|evidence|reach>-number` and `-line`, `need-row`, `coverage-<agent>`, `next-step` (with `next-step-title`, `next-step-action`), `first-launch`, `workflows-empty`, `skills-focus` (with `Show all skills`), `scanned-at`, `team-tile` (with `team-detail`), `evals-summary`, `inbox-summary`; the table `Skills` and its rows by skill name; the asides `Skill detail` (test ids `drawer-description`, `drawer-source` only when a source is known; ⓘ `About foreign installs` holds `foreign-note`) and `Node detail`; labels `Search skills`, `Agent`, `Eval` (first choice `Any eval`), `Drift only` (in the `More` popover, a `<summary>`), `Drift diff`; the radiogroup `Whose` (`Yours <n>`, `Built-in <n>`), built-ins grouped under test id `harness-heading` rows, the drawer's region `Built-in skill`; the `Resolve clash` dialog (`Rename your copy`, `Copy to rename`, `New name`, `Keep both`); test ids `skill-summary`, `skills-empty`, `workflow-summary`, `copy`.
- Workflows: the `Workflow` combobox (ids `bald-mode/playbooks/bug-fix.md`, or a skill name for its whole map), radios `Map` and `List`, buttons `Find` (label `Find in workflow` once open, count in `find-count`; ⌘F opens it), `Focus` (note in `focus-note`), `Fit`, and in the toolbar's `More` popover `Edit workflow` and `Delete workflow` (a workflow you built), `Draft eval` (opens Eval Studio); test id `score-empty`; the asides `Node detail` and `Call detail` (nothing is selected on load; click or Enter on a node opens its detail); Before / after: region `Before / after` (test ids `compare-verdict-head` with `data-verdict`, `compare-verdict-line` with `data-word` `Improved` / `Dropped` / `Still failing`), table `Before / after metrics` (rows `[data-metric]`, sides `[data-check]`, ⓘ `About the thresholds` holding `thresholds-note`, `About Work done`); map nodes `[data-node="skill:<name>"]` or `[data-node="doc:<skill>/<path>"]`, edges `[data-edge="<from>><to>"]`, List rows `[data-row="<id>"]`.
- Evals: region `Eval Studio` with the aside `Drafting agent` (group `The agent asks` with option buttons and `Answer`, field `Ask the agent`, entries `[data-entry=user|assistant|tool]`), test id `studio-summary` (`v1 · draft · 5 tasks · …`), tasks `[data-task="<id>"]` (test id `task-meta`: `should do it`, `should not do it`, `reference fix not checked yet` / `passes its checks` / `fails its checks`, `no reference fix`; `Edit`, `Task title`, `Save task`), region `Trials` (`Trials per task`, `Save`, test id `trials-estimate`), regions `Rubric`, `Runs and limits`, `Test draft` (test ids `test-status`, `test-trial`, `test-estimate`), `Changes from the previous version`; buttons `Test draft`, `Approve v<N>…`, `Run one trial`, `Run all <n> trials`, `Discard`; dialogs `Test draft` (`Start test`) and `Approve suite` (`Warnings`, `Approve v<N>`). A run: test ids `run-status`, `run-summary`, `run-note`, cells `[data-cell="<task>--<n>"]` with `data-outcome`, `Cancel (keep finished trials)`, `Open suite`, region `Manifest`, the aside `Transcript` (test id `trial-summary`, list `Timeline` with `[data-event="<kind>"]`). The Evals list: regions `Suites` and `Runs`. Settings: region `Built-in agent` (`Agent backend`, `ACP agent`, `Model`, test id `agent-setting`). The Skills drawer's `Evals` tab: `Suites covering this skill`, `Draft eval for <name>`, region `Eval results` (`[data-evidence="<suite>"]`, `Re-run <suite>`).
- Scores: regions `Trials passed` and `Rubric` in `Score over time` (caption test id `score-caption`, ⓘ `Pass policy` holding `score-policy`) (test ids `score-completion`, `score-rubric`; points `[data-point="completion-<n>"]` with `data-hollow`, gaps `[data-gap="<label>"]`, ticks `[data-tick="<skill>"]`), the `Score view` radios `Chart` and `Table`, `Expand`, the table `Score table` (rows `[data-row-run="<n>"]`), the aside `Run inspector` (test ids `inspector-headline`, `inspector-counts`, `inspector-why`, `compare-changed`, `compare-none`; `[data-flipped="<task>"]`, `[data-task-row="<task>"]`, buttons `Open transcript of <task> trial <n>: <outcome>`), test id `viewing-run` with `Back to current`, map nodes with `data-changed`. A run: region `Results` (`result-completion`, `result-rubric`, `result-passk` only when tasks ran 3 trials, `result-verdict`, `result-compare`), `Compare before / after` (opens the workflow's Before / after on the two runs), rows `[data-grid-row="<task>"]` with test id `task-why` on a failed task and `Mark as fair test` / `Move to regression`, test id `suite-grown`; in the transcript `[data-grade="<criterion>"]` with `Agree`, `Disagree`, `Note on <criterion>`, `Save`, test id `grade-review`, and `Add failure as task`. Overview: `need-text`, `workflow-row` (`workflow-completion`, `workflow-rubric`, `workflow-age`). Skills: test id `evidence-cell` (empty with `aria-label="untested"` when untested), label `Eval`; the drawer's `save-makes-stale` and `evidence-stale`.
- Team: the dialog `Connect to a team` (`Server address`, `Pairing code`, `Continue`, test id `pair-words`, `They match`); test ids `team-row` (Skills, Team scope), `inbox-item` (`data-kind`), `proposal-detail`, `stale-block`, `update-detail`, `share-file`, `team-offline`; the aside `Team skill detail` (`Get a copy`, `Diff & update`, `Suggest change`, `Undo to v<N>`, `Stop sharing`); the radiogroup `Inbox filter`; the dialog `Share <name>`; regions `Team` (Settings) and `Team evals` (Evals: `Run on <team>`, `Propose <suite> to <team>`, test ids `team-suite`, `team-run-off`, `team-run`, `team-run-detail` with `data-status`, `team-run-where`); Workflows' radiogroup `Scope` (`This Mac`, `Team`) with test ids `team-scope-note`, `workflows-none` and the inspector's `inspector-where`.
- Other homes in one drive: `journeys/overview.mjs` empties the scratch home (`<run>/home`, never a real one), refills it (`makeLargeLibrary` in `tests/fixture-home.ts`, or nothing for an empty home) and clicks Rescan.
- Waits: on observable end states, never fixed sleeps. The scan runs once at startup and takes about 2 s on a real home.
- One-off journeys for a single task go in the run folder. Promote one into `journeys/` when it proves useful again.
- Feature recipes: [`references/features/`](references/features/README.md). Drive every entry point the change can affect.

## Evidence

Each drive writes `/tmp/skiller-<run-id>/<journey>-<label>/` with `report.json` (verdict, commit, each assertion, the video check, the network probe), `video.mp4` (a screenshot every 250 ms, since Playwright's recordVideo blanks or stalls Electron windows), and numbered screenshots.

- Assertions decide, video shows. PASS needs at least one assertion and no FAIL or INCONCLUSIVE. INCONCLUSIVE is not a pass. A missing or one-color video is INCONCLUSIVE.
- Before and after use the same journey and the same fixture.
- Read-only is part of the proof: `pnpm test` includes a test that snapshots the fake home before and after `scan`, `workflow` and `overview` and requires them equal.
- Headless and app agree: `pnpm test` (`tests/engine.test.ts`) checks that `skiller overview --json` and the app's IPC channel return the same Overview for the fixture home.
- A new commit needs the after run again.
- Keyboard only: `journeys/workflows.mjs` ends with a pass that uses Tab, arrows, Enter, Escape and ⌘F, no mouse, and checks every stop shows its focus; `journeys/keyboard.mjs` does the same for the other screens.
- Nothing cut off: a screenshot read by eye misses a label clipped by a few pixels. `journeys/layout.mjs` checks every main screen for anything cut by a clipping box or the window edge. Run it at 1440x900, 1200x760 and 960x600 after any layout change.
- Window size: `VERIFY_VIEWPORT=1200x760` (or `960x600`, the app's minimum width) drives a smaller window; the default is 1440x900. Resizing inside one drive is unreliable under Playwright's Electron emulation, so drive once per size.
- Not covered yet: the `.dmg` image itself (drives run the `.app` it was built from, `release/mac-arm64/Skiller.app`; installing from the `.dmg` and Gatekeeper's Open Anyway are by hand).

## Cleanup

```bash
node .agents/skills/verify-skiller/control-skiller.mjs cleanup
```

Stops only what this run started (pids in the run folder), never by process name, and removes the scratch home and Electron profile (`home`, `user-data`). Evidence stays in `/tmp/skiller-<run-id>/`.

## Helpers

- `control-skiller.mjs`: the control CLI above, from `create-verification-skill`'s starter. `--help` lists commands.
- `journeys/onboarding.mjs` (with `VERIFY_TOUR=1`): the first-launch tour, step by step (your agent, connected through Settings › Agent's own choice), resume after a restart, done and skipped, Settings › General's Take the tour, and its edge states (no agents, no skills, a folder it can't read, no agent to draft). Without `VERIFY_TOUR=1` the seed marks the tour done, so every other journey starts on the Overview. With it, `SKILLER_T3` pins T3 Code to a stand-in path in the run folder, so a T3 Code on the Mac never decides what the tour shows; journeys put an executable there or remove it.
- `journeys/overview.mjs`: Overview tiles, Needs you, agent coverage and the shell (⌘K, Team tile, Evals, Inbox, Settings) on the fixture, a 400-skill library and an empty home.
- `journeys/skill-map.mjs`: fixture skill map: one copy behind two folders, stale lock, no source, the `handoff` clash, Drift only, and the Built-in view (each agent's own, read-only, never drift or clash).
- `journeys/skills.mjs`: the skills lifecycle: sync missing (a skill only Claude Code loads), add from a local git repo by its GitHub URL, a clash under a new name, a partial failure and Retry failed, create, edit (in the app, a draft, an external editor), resolve drift (with its diff) and clash, delete versus remove installs, Undo, History, and unrelated files untouched. See [references/features/skills.md](references/features/skills.md).
- `journeys/workflow-map.mjs`: the whole bald-mode router map on the fixture, missing nodes, when and how a playbook is called.
- `journeys/workflows.mjs`: the first workflow, bug-fix → opening-a-pr → babysit: picker, Map, List, Find, Focus, Fit, source lines, MISSING, the empty score strip, and a keyboard-only pass. See [references/features/workflow-map.md](references/features/workflow-map.md).
- `journeys/evals.mjs`: Draft eval from bug-fix with the scripted agent (its question answered), an inline edit and a revision asked of the agent, Test draft, Approve with its summary and digest, Run one trial and its transcript, a second run cancelled as a partial run, an edit after approval making v2 with the diff, the Evals list, Settings' agent card and the Skills drawer's Evals tab. See [references/features/evals.md](references/features/evals.md).
- `journeys/scores.mjs`: nine seeded runs with known outcomes: the Overview's evidence, Needs you and workflows strip; the bug-fix score strip (plots, suite v2 gap, tdd tick, hollow partial run, Expand, table with exact counts); the run inspector and compare; the map at a run's revisions; Agree / Disagree kept across a restart (`relaunch()`); Add failure as task and Validate; Skills' Evidence column and filter; a save making evidence stale, then Re-run. See [references/features/scores.md](references/features/scores.md).
- `journeys/team.mjs`: the team: `skiller server` on loopback, Connect with the code and three words, a second Mac's share approved in the Inbox, Share from a drawer with its file list, Get a copy, a suggestion approved then Diff & update and Apply, offline (the server stopped) and reconnect. See [references/features/team.md](references/features/team.md).
- `journeys/team-evals.mjs`: team evals on the server with the scripted agent: the owner shares and proposes a suite (both published directly) and runs it; an admin sees Run off with the reason (subscription agent); after the server switches to an API-key agent a member is off until an admin allows him, then runs it; Workflows › Team shows the team workflow and its score strip, read-only, with `acme` as where it ran; then a server speaking team protocol 2 and the app's mismatch message. The app connects as each member in turn (Disconnect, Connect).
- `journeys/layout.mjs`: every main screen, its drawers, sheets and popovers, with a clipping check on each; one window size per drive (`VERIFY_VIEWPORT`).
- `journeys/keyboard.mjs`: keyboard only after setup (⌘K, Tab, arrows, Enter, Escape) on Overview, Skills and its drawer, Evals, Inbox, Settings and the Add sheet: every Tab stop shows its focus, Escape returns focus to where it came from.
- `team/harness.mjs`: the team journeys' server (`node src/cli.ts server …` with its own `HOME`), second Mac and Connect. `team/server-at.mjs`: the same server speaking another team protocol.
- `team/peer.mjs`: the second Mac: one engine operation per run (pair, share, approve, copy, suggest, allow) on its own home.
- `journeys/real-home.mjs`: real home, read-only, with `VERIFY_REAL_HOME=1`.
