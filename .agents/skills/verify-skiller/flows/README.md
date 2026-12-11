# User flows

Every user flow in Skiller as a use case, an end-to-end test and a screen recording. Each `NN-*.mjs` is one flow: its
`useCase` (who, goal, steps, expected result, what a tester checks) and a drive that walks those steps in the real
Electron app, asserting what a user sees at each one.

```sh
pnpm install --frozen-lockfile && pnpm app:build
node .agents/skills/verify-skiller/flows/run-flows.mjs --fast            # the e2e suite, no pauses (~6 min)
node .agents/skills/verify-skiller/flows/run-flows.mjs                   # recorded, paced for people (~45 min)
node .agents/skills/verify-skiller/flows/run-flows.mjs --only 01,04      # some flows
```

| # | Flow |
| --- | --- |
| 01 | First launch: from opening Skiller to a first real result |
| 02 | First launch on a Mac with no skills |
| 03 | See which skills your agents actually use |
| 04 | Does your agent use it? Test a skill, improve it, test again |
| 05 | Browse, filter and inspect skills |
| 06 | Add skills from a GitHub repository |
| 07 | Create a skill, edit one, and undo an edit |
| 08 | Resolve two skills that share a name |
| 09 | Spot a lock out of date and a skill with no source |
| 10 | Resolve a skill that drifted between agents |
| 11 | Make every agent load your skills (Link to all agents) |
| 12 | Delete a skill, undo it, and read its history |
| 13 | Show the skills that came with your tools |
| 14 | Choose the agent that runs your checks |
| 15 | Explore a workflow map |
| 16 | Set up a deep check with the agent, test it and approve it |
| 17 | Run a deep check and read a trial's transcript |
| 18 | Read a workflow's score over time |
| 19 | Let the agent improve a skill, re-run, and compare before / after |
| 20 | When things go wrong: unreachable repo, a failed install, an agent that is not installed |
| 21 | Connect to a team and share skills |
| 22 | Run deep checks on the team server, as owner, admin and member |
| 23 | Use Skiller with the keyboard only |
| 24 | Check the home folder, new-skill folder, version and team settings |

01 is the headline: the first-launch tour, from opening Skiller to a first "Does your agent use it?" score. 04 is the
workbench loop (check, improve, check again). 15–19 reach the map and the deep checks the way a user does: from a
skill's Map and Check tabs. Results merge into the pack's `e2e/results.json`, so give a fresh `--out` for a clean run.

The pack goes to `~/Desktop/skiller-user-flows` (`--out` to change it): `use-cases/`, `videos/` (MP4),
`gifs/` (3× previews), `screenshots/`, `e2e/results.json` and one log per flow.

- **Nothing personal.** Drives run in `/tmp/skiller-flows`, a copy of this checkout, with a scratch home seeded by
  `demo-home.mjs` (14 sample skills across Claude Code, Codex, Cursor and Antigravity) and a neutral account: user
  `tester` on `demo-mac` (`persona-shim.mjs`, also patched into the app's main process). Every step checks the
  screen's text for the real user name, machine name, git identity and home folder; the run checks every file it
  writes and OCRs a frame every 2 s of each video (`ocr-frames.swift`, Vision, on the Mac). Add more private strings
  with `FLOW_FORBIDDEN_EXTRA=a,b`; the list is never written down.
- **No permission prompts.** Video is the page's own frames (Playwright screenshots, encoded with ffmpeg), not a
  screen recording. With AeroSpace installed the window goes to workspace 9.
- **Offline.** Loopback only (control-skiller's offline profile). Agents are `fixtures/fake-acp-agent`; GitHub
  repositories are local mirrors; the team server runs on 127.0.0.1.
- `lib.mjs`: `flow(useCase, body)` paces the drive (captions in a band under the app, a ring on each target, keys
  shown) and checks each step's privacy; `reuse(useCase, journey, marks)` records an existing `journeys/` drive.
