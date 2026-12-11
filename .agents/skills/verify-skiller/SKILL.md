---
name: verify-skiller
description: "Launch and drive Skiller (Electron app on Playwright _electron) to prove a change in the real app: doctor, before and after drives with frame video, PASS / FAIL / INCONCLUSIVE. Drives run offline against a seeded fake home, or read-only against the real home with VERIFY_REAL_HOME=1. Use when a task needs proof that Skiller's Skills home, Check tab, map, deep checks, tour, shell or team behave as a user expects."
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
- Ready when: the window at `renderer/index.html` shows Skills, the first screen (`data-testid="skills-strip"`); with `VERIFY_TOUR=1`, the first-launch tour (`data-testid="tour"`, its step in `data-step`).
- Needs: `pnpm install`, `pnpm app:build`, ffmpeg on `PATH`.
- Two instances side by side: yes. Each drive has its own home and Electron profile in its run folder.
- World per drive: a scratch `HOME` at `/tmp/skiller-<run-id>/home`, seeded by `tests/fixture-home.ts` (links into a git repo, a stale installer lock, drifted plugin copies, `.trash` and `.staging` folders, a small `bald-mode` router, and a month of Claude Code and Codex session logs, `withSessionLogs`, so Skills ranks by use: bald-mode 4×, architect 3×, tdd 2×, grill-me 1×). Electron's profile goes to `user-data/` in the run folder. The app scans `SKILLER_HOME`, which points at the scratch home.
- Real data: `VERIFY_REAL_HOME=1` leaves the scratch home empty and points `SKILLER_HOME` at your real home. Skiller only reads; the drive never writes there. Use it for screenshots of your real skills, with `journeys/real-home.mjs`.
- Built-in agent: the seed sets the scripted ACP agent (`fixtures/fake-acp-agent`, `withFakeAgent` in `tests/fixture-home.ts`, 120 ms between steps) in `<run>/home/.skiller/agent.json`. No real agent, model or network. Trials run in Skiller's own `sandbox-exec`, which macOS can't nest, so the offline profile lets `/usr/bin/sandbox-exec` alone run outside it; Skiller's profile is stricter on the network (only the trial's own loopback ports).
- Team server: `journeys/team.mjs` runs `skiller server` on 127.0.0.1 in the drive's sandbox (loopback is allowed already), with its home at `<run>/team-server`, and a second Mac at `<run>/team-ben`; `journeys/team-evals.mjs` uses `<run>/evals-server` (the scripted agent in its workspace) and `<run>/evals-ben`. Each process gets `HOME` set to its own home (`team/harness.mjs`).
- Writes: `journeys/skills.mjs`, `journeys/home.mjs`, `journeys/check.mjs`, `journeys/evals.mjs` and `journeys/scores.mjs` write only to the scratch home (checks under `<run>/home/.skiller/checks`; deep checks: suites and runs under `<run>/home/.skiller/evals`). The app's Trash is `<run>/home/.Trash` and Open in editor is recorded in `<run>/opened.log`, never run.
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
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/home.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/check.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/skill-map.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/skills.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/edit-proposal.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/workflow-map.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/workflows.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/evals.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/scores.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/compare.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/team.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/team-evals.mjs --label after
VERIFY_UPDATES_FEED=http://127.0.0.1:47615/releases node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/updates.mjs --label after --app <older Skiller.app>   # setup in the journey's header
VERIFY_TOUR=1 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/onboarding.mjs --label after
VERIFY_VIEWPORT=960x600 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/layout.mjs --label after
VERIFY_VIEWPORT=960x600 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/keyboard.mjs --label after
VERIFY_REAL_HOME=1 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/real-home.mjs --label real
node .agents/skills/verify-skiller/control-skiller.mjs snapshot      # ARIA tree, to find handles
node .agents/skills/verify-skiller/control-skiller.mjs screenshot
```

A journey is an ES module:

```js
export default async ({ page, assert, shot }) => {
  await page.getByRole('table', { name: 'Skills' }).getByRole('row', { name: 'architect' }).click();
  await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }), 'the skill opens');
  await shot('architect');
};
```

- A journey also gets `relaunch()`: it quits the app and starts it again on the same scratch home (no reseed) and returns the new page; the video carries on. Use it to prove what a restart keeps.
- `assert.ok`, `assert.equal`, `assert.visible`, `assert.hidden` give PASS or FAIL. `assert.inconclusive` records a check that could not be made.
- Handles: the sidebar's `Places` navigation with one button, `Skills`; footer buttons `Settings`, `Quick jump`, `Rescan`, and `team-tile` (with `team-detail`) only once a team is connected; the `Quick jump` dialog with its `Jump to` field (or press `Meta+k`), which lists the screens (Skills, Settings) and skills. Skills: the strip `skills-strip` (group `Show`) with `strip-used`, `strip-quiet`, `strip-checked` (each a filter; `-number` for its count; Used and Quiet only when there are session logs to read), `usage-note` behind the ⓘ, `inbox-strip` with `inbox-count` while the Inbox has something, `sync-open` (`Link to all agents · N`) beside `Add skill` when an agent misses some, opening the dialog `Link to all agents` (rows `sync-agent[data-dest]`, each a `switch` with test id `sync-toggle-<dest>`, `Paths` showing `sync-paths`, confirm `sync-confirm`: `Add N link(s)`); `skill-summary` (`8 of yours · last 30 days`); the table `Skills` (rows by name, ranked by use; `used-cell`, `check-cell`); `skills-empty`, `skills-focus`, `scanned-at` (`Skills checked N min ago`; `Rescan`'s title lists the folders it reads). The views that left the sidebar open from a skill and show `view-bar` with `view-back`: Map (a skill's `Map` tab › `Open map`), the deep checks (a skill's `Check` tab › region `Deep check`), the Inbox (`inbox-strip`). `journeys/nav.mjs` has `openMap`, `openCheck` and `openDeepChecks`. The aside `Skill detail` opens on `Content` (tabs `Content`, `Check`, `Map` for a skill that calls others, `Installs`, `History`); test ids `drawer-description`, `drawer-source` only when a source is known; Installs rows `install-row[data-dest]` with `install-state`, `Install` or `Remove` (`install-remove`, runs at once into the toast) and `install-hint` where there is neither; `Delete…` opens the dialog `Delete` (radiogroup `What to delete`: `Delete everywhere` / `Remove from agents`, `delete-what`, the plan inline with `plan-repo` and `plan-workflows` warnings, confirm `delete-confirm`); labels `Search skills`, `Agent`, the switches `Drift` and `No source` (in the `More` popover, a `<summary>`), `Drift diff`; SKILL.md renders (`SkillMarkdown`, radiogroup `View`: `Rendered` / `Raw`); the radiogroup `Whose` (`Yours <n>`, `From tools <n>`), built-ins grouped under test id `harness-heading` rows, the drawer's region `Built-in skill`; the `Resolve clash` dialog (`Rename your copy`, `Copy to rename`, `New name`, `Keep both`); test ids `copy` (Installs tab), `workflow-summary`.
- Check (heading `Does your agent use it?`, `CHECK_NAME` in `ui/check.logic.ts`; region `Check`, test id `check`): ⓘ `About the check` holding `check-cap` (`≤ 2 min each · ≤ $1.`), `check-empty` with `check-intro`, `Draft 6 prompts` and `Write my own`, `check-drafting` (a `Working` line), the lists headed `Should use it` and `Should leave it alone` (aria `Should load it` and `Shouldn't load it`; items `[data-prompt]` with `data-outcome` fired|quiet|… and `data-right`, a button opening `check-transcript`, under which `compare-open`: `Compare answers with and without it`), `check-run` (`Run the test`, the cap as its title), `check-running` (a `Working` line) with Cancel, `check-result` (its title is the run's agent, setup and cost) holding `check-before` (`4/6 →`), `check-score`, `check-delta` (`▲ +2`), `check-split` (`Used it 1 of 3 times it should · left it alone 3 of 3 times it shouldn't.`), `check-others` (a `switch`, `With my other skills`); `check-improve` (Improve…), the proposal `edit-proposal`, `check-edited`, `check-rerun` (Re-check), `Edit prompts` (form `Edit prompts`, `Save prompts`), `check-blocked` with `Agent settings`.
- Map: the `Map` combobox (ids `bald-mode/playbooks/bug-fix.md`, or a skill name for its whole map; only playbooks, built workflows and skills that call others), radios `Map` and `List`, buttons `Find` (label `Find in map` once open, count in `find-count`; ⌘F opens it), `Focus` (note in `focus-note`), `Fit`, and in the toolbar's `More` popover `Edit workflow` and `Delete workflow` (a workflow you built), `Deep check` (opens its studio); test id `score-empty`; the asides `Node detail` and `Call detail` (nothing is selected on load; click or Enter on a node opens its detail); Before / after: region `Before / after` (test ids `compare-verdict-head` with `data-verdict`, `compare-verdict-line` with `data-word` `Improved` / `Dropped` / `Still failing`), table `Before / after metrics` (rows `[data-metric]`, sides `[data-check]`, ⓘ `About the thresholds` holding `thresholds-note`, `About Work done`); map nodes `[data-node="skill:<name>"]` or `[data-node="doc:<skill>/<path>"]`, edges `[data-edge="<from>><to>"]`, List rows `[data-row="<id>"]`.
- Deep check: region `Deep check` with the aside `Drafting agent` (group `The agent asks` with option buttons and `Answer`, field `Ask the agent`, entries `[data-entry=user|assistant|tool]`), test id `studio-summary` (`v1 · draft · 5 tasks · …`), tasks `[data-task="<id>"]` (test id `task-meta`: `should do it`, `should not do it`, `reference fix not checked yet` / `passes its checks` / `fails its checks`, `no reference fix`; `Edit`, `Task title`, `Save task`), test ids `studio-purpose` and `trials-estimate` (`A full run: 15 trials ≈ …`) in the header; the disclosure region `Trials, rubric and limits` holding region `Trials` (`Trials per task`, `Save`), regions `Rubric`, `Runs and limits`; the folded region `Test draft` (test ids `test-status`, `test-trial`, `test-estimate`), `Changes from the previous version`; buttons `Test draft`, `Approve v<N>…`, `Run one trial`, `Run all <n> trials`, `Discard`; dialogs `Test draft` (`Start test`) and `Approve suite` (`Warnings`, `Approve v<N>`). A run: test ids `run-status`, `run-summary`, `run-note`, cells `[data-cell="<task>--<n>"]` with `data-outcome`, `Cancel (keep finished trials)`, `Open suite`, region `Manifest`, the aside `Transcript` (test id `trial-summary`, list `Timeline` with `[data-event="<kind>"]`). The list of deep checks (the view bar's `view-list`, All deep checks, from one deep check or run): test ids `evals-about`, `evals-counts`; region `Your deep checks` (rows `[data-suite]` with `suite-state` Ready to run / Waiting for your OK, `suite-last-run` with Not run yet, `Run` and `Approve…`) and `Runs`. The Inbox: `inbox-summary`, `inbox-empty`, items `inbox-item` (`inbox-sentence`, `inbox-meta`) with their row's `inbox-actions` (Approve / Reject, Approve… / Discard). Settings: region `Built-in agent` (`Agent backend`, `ACP agent`, `Model`, test id `agent-setting`). The Skills drawer's `Check` tab, region `Deep check` (coding skills, or ones a suite covers): `Suites covering this skill` (`Open`), `Set up a deep check`, `[data-evidence="<suite>"]`; the Content tab's `evidence-stale` with `Re-run <suite>`.
- Scores: regions `Trials passed` and `Rubric` in `Score over time` (caption test id `score-caption`, ⓘ `Pass policy` holding `score-policy`) (test ids `score-completion`, `score-rubric`; points `[data-point="completion-<n>"]` with `data-hollow`, gaps `[data-gap="<label>"]`, ticks `[data-tick="<skill>"]`), the `Score view` radios `Chart` and `Table`, `Expand`, the table `Score table` (rows `[data-row-run="<n>"]`), the aside `Run inspector` (test ids `inspector-headline`, `inspector-counts`, `inspector-why`, `compare-changed`, `compare-none`; `[data-flipped="<task>"]`, `[data-task-row="<task>"]`, buttons `Open transcript of <task> trial <n>: <outcome>`), test id `viewing-run` with `Back to current`, map nodes with `data-changed`. A run: region `Results` (`result-completion`, `result-rubric`, `result-passk` only when tasks ran 3 trials, `result-verdict`, `result-compare`), `Compare before / after` (opens the workflow's Before / after on the two runs), rows `[data-grid-row="<task>"]` with test id `task-why` on a failed task and `Mark as fair test` / `Move to regression`, test id `suite-grown`; in the transcript `[data-grade="<criterion>"]` with `Agree`, `Disagree`, `Note on <criterion>`, `Save`, test id `grade-review`, and `Add failure as task`. The drawer's `save-makes-stale` and `evidence-stale`.
- Writes: a plan dialog (`PlanDialog`) shows the ops (skips folded under `plan-left-alone`, `Left alone (n)`), warnings `plan-repo` and `plan-workflows`, and its verb; a clean run closes it at once and the `Toast` says what happened, with `Undo`. Only a failure keeps it open: `N failed`, `Retry failed`, `Close`. The Add sheet's plan is behind `add-plan` (`What it writes`), its `Install for` agents are `switch`es, and Install or Create closes into the toast the same way.
- Team: the dialog `Connect to a team` (`Server address`, `Pairing code`, `Continue`, test id `pair-words`, `They match`); test ids `team-row` (Skills, Team scope), `inbox-item` (`data-kind`), `proposal-detail`, `stale-block`, `update-detail`, `share-file`, `team-offline`; the aside `Team skill detail` (`Get a copy`, `Diff & update`, `Suggest change`, `Undo to v<N>`, `Stop sharing`); the radiogroup `Inbox filter`; the dialog `Share <name>`; regions `Team` (Settings, with `Connect to a team…` when not connected) and `Team evals` (the list of deep checks: `Run on <team>`, `Propose <suite> to <team>`, test ids `team-suite`, `team-run-off`, `team-run`, `team-run-detail` with `data-status`, `team-run-where`); the map's radiogroup `Scope` (`This Mac`, `Team`) with test ids `team-scope-note`, `workflows-none` and the inspector's `inspector-where`.
- Other homes in one drive: `journeys/home.mjs` empties the scratch home (`<run>/home`, never a real one), refills it (`makeLargeLibrary` in `tests/fixture-home.ts`, or nothing for an empty home) and clicks Rescan.
- Waits: on observable end states, never fixed sleeps. The scan runs once at startup and takes about 2 s on a real home.
- One-off journeys for a single task go in the run folder. Promote one into `journeys/` when it proves useful again.
- Feature recipes: [`references/features/`](references/features/README.md). Drive every entry point the change can affect.

## Evidence

Each drive writes `/tmp/skiller-<run-id>/<journey>-<label>/` with `report.json` (verdict, commit, each assertion, the video check, the network probe), `video.mp4` (a screenshot every 250 ms, since Playwright's recordVideo blanks or stalls Electron windows), and numbered screenshots.

- Assertions decide, video shows. PASS needs at least one assertion and no FAIL or INCONCLUSIVE. INCONCLUSIVE is not a pass. A missing or one-color video is INCONCLUSIVE.
- Before and after use the same journey and the same fixture.
- Read-only is part of the proof: `pnpm test` includes a test that snapshots the fake home before and after `scan`, `workflow` and `overview` and requires them equal; `tests/checks.test.ts` checks a check never writes to the skill.
- Headless and app agree: `pnpm test` (`tests/engine.test.ts`) checks that `skiller overview --json` and the app's IPC channel return the same Overview for the fixture home.
- A new commit needs the after run again.
- Keyboard only: `journeys/workflows.mjs` ends with a pass that uses Tab, arrows, Enter, Escape and ⌘F, no mouse, and checks every stop shows its focus; `journeys/keyboard.mjs` does the same for Skills, a skill's Check tab, the Inbox, Settings and the Add sheet.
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
- `journeys/onboarding.mjs` (with `VERIFY_TOUR=1`): the first-launch tour, step by step: welcome; your skills, counted and ranked by use; your agent, connected through Settings › Agent's own choice; then step 4, Test a skill ("Does your agent use it?"), on the most used skill, drafted and run, ending on its Check tab with the score, timed from welcome to first result (under 10 minutes). Resume after a restart, done and skipped, Settings › General's Take the tour, and its edge states (no agents, no skills, a folder it can't read, no agent to run the check). Without `VERIFY_TOUR=1` the seed marks the tour done, so every other journey starts on Skills. With it, `SKILLER_T3` pins T3 Code to a stand-in path in the run folder, so a T3 Code on the Mac never decides what the tour shows; journeys put an executable there or remove it.
- `journeys/home.mjs`: Skills as home: the strip (Used, Quiet, Checked) from the seeded session logs, rows ranked by use, the Quiet filter, a skill's Map tab to its map and back, ⌘K, Settings; then a 400-skill library with no logs (no Used or Quiet, never zeros) and an empty home.
- `journeys/check.mjs`: "Does your agent use it?" on architect: Draft 6 prompts, the cap (ⓘ and Run's hover), 4/6 with the split, each outcome and its transcript, Compare answers from a transcript, the row's Check cell, Improve… → review → apply → Re-check reads 4/6 → 6/6 ▲ +2, the Checked filter; the check is stored in `.skiller/checks`, never in the skill.
- `journeys/skill-map.mjs`: fixture skill map: one copy behind two folders, stale lock, no source, the `handoff` clash, Drift only, and the Built-in view (each agent's own, read-only, never drift or clash).
- `journeys/skills.mjs`: the skills lifecycle: Link to all agents (a skill only Claude Code loads), add from a local git repo by its GitHub URL, a clash under a new name, a partial failure and Retry failed, create, edit (in the app, a draft, an external editor), resolve drift (with its diff) and clash, Delete everywhere versus Remove from agents, Remove from one agent, Undo, History, and unrelated files untouched; every clean write closes into the toast. See [references/features/skills.md](references/features/skills.md).
- `journeys/workflow-map.mjs`: the whole bald-mode router map on the fixture, missing nodes, when and how a playbook is called.
- `journeys/workflows.mjs`: bald-mode's map from its Map tab, then its bug-fix playbook, bug-fix → opening-a-pr → babysit: picker (only skills that call others), Map, List, Find, Focus, Fit, source lines, MISSING, the empty score strip, and a keyboard-only pass from ⌘K. See [references/features/workflow-map.md](references/features/workflow-map.md).
- `journeys/evals.mjs`: the Deep check from bug-fix's map with the scripted agent (its question answered), an inline edit and a revision asked of the agent, Test draft, Approve with its summary and digest, Run one trial and its transcript, a second run cancelled as a partial run, an edit after approval making v2 with the diff, the list of deep checks, Settings' agent card and a skill's Check tab with its Deep check section. See [references/features/evals.md](references/features/evals.md).
- `journeys/scores.mjs`: nine seeded runs with known outcomes: the bug-fix score strip (plots, suite v2 gap, tdd tick, hollow partial run, Expand, table with exact counts); the run inspector and compare; the map at a run's revisions; Agree / Disagree kept across a restart (`relaunch()`); Add failure as task and Validate; a skill's Deep check section on its Check tab; a save making evidence stale, then Re-run. See [references/features/scores.md](references/features/scores.md).
- `journeys/team.mjs`: the team: `skiller server` on loopback, Connect with the code and three words, a second Mac's share approved in the Inbox, Share from a drawer with its file list, Get a copy, a suggestion approved then Diff & update and Apply, offline (the server stopped) and reconnect. See [references/features/team.md](references/features/team.md).
- `journeys/team-evals.mjs`: team evals on the server with the scripted agent: the owner shares and proposes a suite (both published directly) and runs it; an admin sees Run off with the reason (subscription agent); after the server switches to an API-key agent a member is off until an admin allows him, then runs it; the map's Team scope shows the team's skill and its score strip, read-only, with `acme` as where it ran; then a server speaking team protocol 2 and the app's mismatch message. The app connects as each member in turn (Disconnect, Connect).
- `journeys/layout.mjs`: every main screen, its drawers, sheets and popovers, with a clipping check on each, and a hit check: every button, link and summary at least 24 x 24 px and none in a window drag region (`hit-report.json`); one window size per drive (`VERIFY_VIEWPORT`).
- `journeys/keyboard.mjs`: keyboard only after setup (⌘K, Tab, arrows, Enter, Escape) on Skills and its drawer, a skill's Check tab, the Inbox, Settings and the Add sheet: every Tab stop shows its focus, Escape returns focus to where it came from.
- `team/harness.mjs`: the team journeys' server (`node src/cli.ts server …` with its own `HOME`), second Mac and Connect. `team/server-at.mjs`: the same server speaking another team protocol.
- `team/peer.mjs`: the second Mac: one engine operation per run (pair, share, approve, copy, suggest, allow) on its own home.
- `journeys/real-home.mjs`: real home, read-only, with `VERIFY_REAL_HOME=1`.
