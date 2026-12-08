# User flows

Every user flow in Skiller as a use case, an end-to-end test and a screen recording. Each `NN-*.mjs` is one flow: its
`useCase` (who, goal, steps, expected result, what a tester checks) and a drive that walks those steps in the real
Electron app, asserting what a user sees at each one.

```sh
pnpm install --frozen-lockfile && pnpm app:build
node .agents/skills/verify-skiller/flows/run-flows.mjs --fast            # the e2e suite, no pauses (~6 min)
node .agents/skills/verify-skiller/flows/run-flows.mjs                   # recorded, paced for people (~45 min)
node .agents/skills/verify-skiller/flows/run-flows.mjs --only 05,17      # some flows
```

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
