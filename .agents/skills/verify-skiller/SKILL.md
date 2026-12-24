---
name: verify-skiller
description: "Launch and drive Skiller (Electron app on Playwright _electron) to prove a change in the real app: doctor, before and after drives with frame video, PASS / FAIL / INCONCLUSIVE. Drives run offline against a seeded fake home, or read-only against the real home with VERIFY_REAL_HOME=1. Use when a task needs proof that Skiller's Sessions, Skills list, Test tab, Tests list, results, tour, shell or team behave as a user expects."
---

# Verify Skiller

Drive Skiller the way a user does and prove behavior with assertions and video. Every command runs from the repo root:

```bash
node .agents/skills/verify-skiller/control-skiller.mjs --help
```

Run output goes to `/tmp/<checkout folder>-<run-id>/` (`/tmp/skiller-<run-id>/` in a checkout named skiller). It is never committed. `RUN_ID` picks the run; without it, commands use this checkout's latest run. Give it `skiller` somewhere (`skiller-j-tests`): `home.mjs`, `skills.mjs` and `onboarding.mjs` refuse a home whose path lacks it.

## Launch

```bash
test -x node_modules/electron/dist/Electron.app/Contents/MacOS/Electron || node node_modules/electron/install.js
pnpm app:build                                                     # the drive runs the built bundle
node .agents/skills/verify-skiller/control-skiller.mjs doctor --pre   # ffmpeg and sandbox-exec present
node .agents/skills/verify-skiller/control-skiller.mjs launch         # prints: export RUN_ID=<id>
export RUN_ID=<id>
```

- Starts: nothing long-lived. Each drive launches Electron from `package.json` `main` (`app/out/main/index.mjs`) through Playwright `_electron`, a fresh app per drive, and closes it after.
- Packaged app: `--app release/mac-arm64/Skiller.app` (after `pnpm app:package`) launches that app's own executable instead, with its bundle and its packaged `fixtures/`. `doctor --app …` checks the package is newer than the source; each drive asserts `the drive runs the packaged app` (`app.isPackaged`, the executable inside the `.app`) and `report.json` names the app and its version. The team server in the team journeys still runs headless from the checkout (`node src/cli.ts server run`).
- Ready when: the window at `renderer/index.html` shows Sessions, the first screen (`data-testid="sessions-answer"`), or Skills in a home with no session logs (`skill-summary`); with `VERIFY_TOUR=1`, the first-launch tour (`data-testid="tour"`, its step in `data-step`).
- Needs: `pnpm install`, `pnpm app:build`, ffmpeg on `PATH`.
- Two instances side by side: yes. Each drive has its own home and Electron profile in its run folder.
- World per drive: a scratch `HOME` at `/tmp/skiller-<run-id>/home`, seeded by `tests/fixture-home.ts` (links into a git repo, a stale installer lock, drifted plugin copies, `.trash` and `.staging` folders, a small `bald-mode` router, and a month of Claude Code and Codex session logs, `withSessionLogs`, so the app opens on Sessions and Skills ranks by use: bald-mode 4×, architect 3×, tdd 2×, grill-me 1×). Electron's profile goes to `user-data/` in the run folder. The app scans `SKILLER_HOME`, which points at the scratch home.
- Real data: `VERIFY_REAL_HOME=1` leaves the scratch home empty and points `SKILLER_HOME` at your real home. Skiller only reads; the drive never writes there. Use it for screenshots of your real skills, with `journeys/real-home.mjs`.
- Built-in agent: the seed sets the scripted ACP agent (`fixtures/fake-acp-agent`, `withFakeAgent` in `tests/fixture-home.ts`, 120 ms between steps) in `<run>/home/.skiller/agent.json`. No real agent, model or network. Trials run in Skiller's own `sandbox-exec`, which macOS can't nest, so the offline profile lets `/usr/bin/sandbox-exec` alone run outside it; Skiller's profile is stricter on the network (only the trial's own loopback ports).
- Team server: `journeys/team.mjs` runs `skiller server` on 127.0.0.1 in the drive's sandbox (loopback is allowed already), with its home at `<run>/team-server`, and a second Mac at `<run>/team-ben`; `journeys/team-evals.mjs` uses `<run>/evals-server` (the scripted agent in its workspace) and `<run>/evals-ben`. Each process gets `HOME` set to its own home (`team/harness.mjs`).
- Writes: `journeys/sessions.mjs`, `journeys/skills.mjs`, `journeys/home.mjs`, `journeys/check.mjs`, `journeys/work-test.mjs`, `journeys/tests.mjs` and `journeys/scores.mjs` write only to the scratch home (quick tests under `<run>/home/.skiller/checks`; work tests, their tasks and runs under `<run>/home/.skiller/evals`). The app's Trash is `<run>/home/.Trash` and Open in editor is recorded in `<run>/opened.log`, never run.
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
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/sessions.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/home.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/check.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/calls.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/skills.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/edit-proposal.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/work-test.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/tests.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/scores.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/team.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/team-evals.mjs --label after
VERIFY_UPDATES_FEED=http://127.0.0.1:47615/releases node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/updates.mjs --label after --app <older Skiller.app>   # setup in the journey's header
VERIFY_TOUR=1 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/onboarding.mjs --label after
VERIFY_TOUR=1 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/words.mjs --label after
node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/layout.mjs --label after
VERIFY_VIEWPORT=960x600 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/layout.mjs --label after-960
VERIFY_VIEWPORT=960x600 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/keyboard.mjs --label after
VERIFY_REAL_HOME=1 node .agents/skills/verify-skiller/control-skiller.mjs drive .agents/skills/verify-skiller/journeys/real-home.mjs --label real
node .agents/skills/verify-skiller/control-skiller.mjs snapshot      # ARIA tree, to find handles
node .agents/skills/verify-skiller/control-skiller.mjs screenshot
```

A journey is an ES module:

```js
import { openSkills } from './nav.mjs';

export default async ({ page, assert, shot }) => {
  await openSkills(page);
  await page.getByRole('table', { name: 'Skills' }).getByRole('row', { name: 'architect' }).click();
  await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }), 'the skill opens');
  await shot('architect');
};
```

- A journey also gets `relaunch()`: it quits the app and starts it again on the same scratch home (no reseed) and returns the new page; the video carries on. Use it to prove what a restart keeps.
- `assert.ok`, `assert.equal`, `assert.visible`, `assert.hidden` give PASS or FAIL. `assert.inconclusive` records a check that could not be made.
- The app does three jobs: what your sessions did with your skills, your skills, and whether they work. There is no Map, workflow graph, builder, Eval Studio or Run page, and no rubric, threshold, grade review, Approve, suite version or run number anywhere.
- Sidebar: navigation `Places` is Sessions, Skills and Tests (⌘1, ⌘2, ⌘3); Settings sits in the footer (General, Folders, Agent, Team). The Inbox shows in the sidebar only once paired; Team stays hidden until Settings › Team › Connect to a team…. `journeys/nav.mjs` has `openSkills(page)`, `openCheck(page, skill)` (a skill's Test tab) and `openTests(page)`.
- Sessions (`screens/sessions/`): `sessions-answer`, `sessions-agents`, `sessions-lead` (`Check the latest`), the radios `7 days` and `30 days`, the region `Needs a look` (`look-ask`, `look-miss`, `look-repeat`, each with its action), rows `[data-session]` (`session-skills`, `session-unmet`, `session-checking`, `session-skipped`), `Find missed skills` (`review-says`, `review-start`, `review-refused`, `review-running`, `review-failed`, `review-line`). A row opens the `Session detail` drawer: `follow-says`, `Check <skill>`, `follow-running`, `follow-before`, `follow-counts`, `follow-step` (`data-result`), `follow-done`, `follow-none`, `follow-note`, `Check <skill> again`, the `Timeline` region (`moment-prompt`, `data-unmet` on one whose skill never loaded, `moment-load`) and `session-shown`. Logs come from `tests/fixture-sessions.ts` (`claudeSession`, `codexSession`), in a journey's `seed`.
- Select a row in the Skills table. The `Skill detail` drawer has Skill, Test and Agents tabs. Skill has the `Calls` chips (`skill-calls`, each a button that opens that skill; missing calls as `<name> (missing)`) and `Called by` chips (`called-by`). Test holds both questions. Agents has drift, same-name clashes and installs.
- Test, level 1, "Does your agent use it?" (`CheckTab.tsx`, region `Quick test`): `Test it · ≤ $1` (`check-run`) drafts and runs; then `check-score`, `check-split`, `check-delta` (`vs last run ▲ +N`), `check-transcript`, Fix it (`check-improve`) and Apply, which re-tests by itself. After a manual edit, `check-edited` and Re-check.
- Test, level 2, "Does it do the job?" (`ui/WorkTest.tsx`, `work-test`): `Test the work` (`work-draft`) drafts three tasks, each with `Done when` (labels `Task N title|prompt|done when`); `work-save` after an edit; `Run 3 tasks · ≤ $3` (`work-run`, pinned in `work-bar`) is the approval, its cap on its hover; `Without the skill` (`work-run-without`) is opt-in; the `Ask the agent` icon button (`work-chat-link`) opens `work-chat`, which `Hide the chat` (`work-chat-close`) in its own header closes. With tasks, an idle quick test folds to one line (`check-unfold`). Results come back as `work-result-with` and `work-result-without`. Drive it with `journeys/work-test.mjs`.
- Tests (`screens/evals/EvalsScreen.tsx`): `tests-summary`, the `Drafts waiting` region, `History` (`[data-history="job:<run>"]`, `history-result`). A run opens full width (`TestResult.tsx`, region `Test result`): Cancel while it goes, `result-done`, `result-vs`, `run-note`, `run-changed`, `Tasks` with tries (`data-cell`), `Score over time` (`data-point`), the `Transcript` aside, Fix it and `Open <skill>`. Drive it live with `journeys/tests.mjs` and on seeded history with `journeys/scores.mjs`.
- Writes: a plan dialog (`PlanDialog`) shows the ops (skips folded under `plan-left-alone`, `Left alone (n)`), warnings `plan-repo` and `plan-workflows`, and its verb; a clean run closes it at once and the `Toast` says what happened, with `Undo`. Only a failure keeps it open: `N failed`, `Retry failed`, `Close`. The Add sheet's plan is behind `add-plan` (`What it writes`), its `Install for` agents are `switch`es, and Install or Create closes into the toast the same way.
- Team: the dialog `Connect to a team` (`Server address`, `Pairing code`, `Continue`, test id `pair-words`, `They match`); test ids `team-row` (Skills, Team scope), `inbox-item` (`data-kind`), `proposal-detail`, `stale-block`, `update-detail`, `share-file`, `team-offline`; the aside `Team skill detail` (`Get a copy`, `Diff & update`, `Suggest change`, `Undo to v<N>`, `Stop sharing`); the radiogroup `Inbox filter`; the dialog `Share <name>`; regions `Team` (Settings, with `Connect to a team…` when not connected) and `Team tests` (in Tests once paired: `Run on <team>`, `Propose <suite> to <team>`, test ids `team-suite`, `team-run-off`, `team-run`, `team-run-detail` with `data-status`, `team-run-where`).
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
- Keyboard only: run `journeys/keyboard.mjs` at the minimum size and verify focus after Escape.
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
- `journeys/onboarding.mjs` (VERIFY_TOUR=1) covers skills, agent and test, including restart, skip and empty states.
- `journeys/sessions.mjs` covers Sessions on its own logs: the answer and the list, both fixable asks and what they do (one is a change with its diff and Undo), the timeline, Did it follow the skill? (the line that leads there, cancel, the row while the drawer is closed, results, quote, Make the skill clearer, Check again, a project's own skill), Find missed skills (one that can't start, a miss into its test, a repeat into New skill, Not right), a skill that loads only when asked, and no logs. See [references/features/sessions.md](references/features/sessions.md).
- `journeys/readme.mjs` takes the README's picture of Sessions on a made-up week (`readme-sessions.png`; its header has the command that makes `assets/readme/sessions.png` from it).
- `journeys/home.mjs` checks the first screen, usage filters, navigation, a large library and the empty state.
- `journeys/check.mjs` covers the quick test, the proposal and the new score.
- `journeys/calls.mjs`: the Calls chips word for word, with `(missing)` calls after installed ones and none for a skill that calls nothing; then one copy behind two folders, stale lock, no source, the `handoff` clash, Drift only, and skills that came with a tool (each agent's own, read-only, never drift or clash). See [references/features/calls.md](references/features/calls.md).
- `journeys/skills.mjs`: the skills lifecycle: adding to an agent what it misses (a skill only Claude Code loads), add from a local git repo by its GitHub URL, a clash under a new name, a partial failure and Retry failed, create, edit (in the app, a draft, an external editor), resolve drift (with its diff) and clash, Delete everywhere versus Remove from agents, Remove from one agent, Undo, History, and unrelated files untouched; every clean write closes into the toast. See [references/features/skills.md](references/features/skills.md).
- `journeys/work-test.mjs` covers level 2 in the drawer: draft, edit and Save a `Done when`, relaunch and resume from Drafts waiting, the chat link, Run with its cap, the result back in the drawer, and Without the skill. See [references/features/work-test.md](references/features/work-test.md).
- `journeys/tests.mjs` covers Tests and the full-width result live (tdd, one task scripted to fail): empty Tests, Cancel mid-run keeping finished tries, a new baseline, vs last run and its tip, a skill changed between runs, the score over time, a read-only transcript, History with spend, and Fix it into the drawer and back to the run. See [references/features/tests.md](references/features/tests.md).
- `journeys/scores.mjs` checks the result on seeded runs with known outcomes (errored, stopped, a change of tasks, a fall).
- `journeys/team.mjs`: the team: `skiller server` on loopback, Connect with the code and three words, a second Mac's share approved in the Inbox, Share from a drawer with its file list, Get a copy, a suggestion approved then Diff & update and Apply, offline (the server stopped) and reconnect. See [references/features/team.md](references/features/team.md).
- `journeys/team-evals.mjs` covers Team tests once paired: who may run on the team server (owner, admin, member, subscription versus API key), team runs by who ran them, and the version mismatch.
- `journeys/layout.mjs`: every main screen, its drawers, sheets and popovers, with a clipping check on each, and a hit check: every button, link and summary at least 24 x 24 px and none in a window drag region (`hit-report.json`); one window size per drive (`VERIFY_VIEWPORT`).
- `journeys/keyboard.mjs` checks visible focus, keyboard navigation and Escape.
- `journeys/themes.mjs`: the theme picker, each theme on Sessions, Skills, the drawer's score, the agent chat and Settings, and the choice kept across a restart.
- `journeys/perf.mjs`: frame times on a 500-skill library (scroll, drawer, screens; median of 3) into `perf.json`. Compare before and after on the same machine.
- `journeys/motion.mjs`: real-speed clips of the motion (launch, drawer, the cut on a miss, a cancel and a pass, theme, ⌘K) into `clips/`, and checks of what each motion must and must not do. Clips come from an unpinned CDP screencast that keeps only the clip's most common frame size: pinned metrics, or frames of another size, can show the window in one corner, and `beginFrameSubscription` caps at 30 fps. A passing drive is not a right clip: look at the frames.
- `team/harness.mjs`: the team journeys' server (`node src/cli.ts server …` with its own `HOME`), second Mac and Connect. `team/server-at.mjs`: the same server speaking another team protocol.
- `team/peer.mjs`: the second Mac: one engine operation per run (pair, share, approve, copy, suggest, allow) on its own home.
- `journeys/real-home.mjs`: real home, read-only, with `VERIFY_REAL_HOME=1`.
