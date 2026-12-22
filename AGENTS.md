# AGENTS.md

Skiller maps your agent skills and workflows and proves them with evals (docs/product/goals.md, docs/product/plan.md). `src/` is the plain-Node core, engine, team server and CLI; `app/` is the Electron app. Rules a tool checks are left out here: `pnpm check` and CI tell you.

## Commands

- `pnpm install --frozen-lockfile`
- `pnpm check`: types for the three projects (`.`, `app`, `app/renderer`), then `pnpm lint` (oxlint type-aware, `scripts/lint-repo.ts`, `scripts/scan-private.ts`, knip).
- `pnpm lint:private` scans every file for personal information; `pnpm lint:private:history` scans every commit. Private words of your own go in `.private-terms` (git-ignored).
- `pnpm test`: `node --test tests/*.test.ts`, against a fake home; no network beyond loopback.
- `pnpm app:dev` runs the app from source; `pnpm app:renderer` serves the UI alone in Vite.
- `pnpm app:package` builds `release/Skiller-<version>-arm64.dmg`; `pnpm app:smoke` smoke-tests the packaged app.
- `pnpm skiller` (the week), `sessions`, `session`, `followed`, `review`, `card`, `scan`, `overview`, `workflow <entry>` (docs/cli.md), and `pnpm skiller server …` for the team server (docs/server.md).
- `pnpm cli:build` bundles the command line as an npm package in `dist/npm/`; it is not published (docs/releasing.md).
- `pnpm brand:icons` renders `assets/brand/icon.png` and `icon.icns` from the chosen logo.
- Proof in the real app: the `verify-skiller` skill (`.agents/skills/verify-skiller/SKILL.md`), one journey per area in `journeys/` (sessions, home, skills, check, work-test, tests, calls, scores, team, team-evals, …); `--app release/mac-arm64/Skiller.app` drives the packaged app.

## Layers

- `src/` runs in plain Node and never imports `app/`, Electron or React (`.oxlintrc.json`). `src/core/` scans and parses; it is read-only.
- `src/engine/`: `createEngine({ home })` returns `SkillerApi` (`types.ts`), the one API the app, the CLI and the team server call. The data model is `model.ts`. Evals (`evals/`, trials in `sandbox-exec`), the built-in agent (`agent/`) and the team client (`team/`) live here; its data is under `<home>/.skiller/`, written atomically.
- `src/cli.ts` reads the arguments; `src/cli/*.ts` builds each report and renders it as text (pure: a view in, text out).
- `src/server/`: `skiller server`, the headless team server on the same engine: the gateway (TLS, pairing), the team store, and `access.ts`, where every team write is checked. It serves only team-scope records.
- `skills/skill-receipts/`: a skill for people to install, so an agent can answer from its own receipt.
- `fixtures/`: `bug-fix-eval/` is the repository eval trials run on (packaged with the app, its hidden `.eval/` included); `fake-acp-agent/` is the scripted agent tests and drives use instead of a real one.
- `app/main/` is the Electron main process: the engine behind one IPC channel (`router.ts`), and the updater (`app-updater.ts`).
- `app/bridge.ts` types `window.skiller`; `app/preload.ts` implements it.
- `app/renderer/`: `shell/` (sidebar, ⌘K, update row), `screens/<name>/` (one folder per screen, with its `*.logic.ts`), `ui/` (shared components). Screens import from `ui/`, never from each other.
- `*.logic.ts` is the pure, tested half of a screen: no React or Electron. Put logic there.

## Rules the tools don't check

- Follow docs/design/style.md for UI: flat, black tiles, thick outlines, blood only as the accent.
- A change a user would notice adds a line under `## Unreleased` in `CHANGELOG.md`.
- Test what a user or caller sees, not the source text. A rule about the repo itself goes in `scripts/lint-repo.ts`.

## Never

- Never commit a real name, email, home folder, hostname, address or screenshot of real skills: use `/Users/you`, `fixture@example.com`, Ana, Ben and Cal, and the fixture home. Proof and drive output stays out of the repository.
- Never write to a real `~/.agents`, `~/.claude`, `~/.codex`, `~/.cursor` or `~/.skiller` from tests or drives; use the fake home.
- Never run a real paid or subscription agent from tests or drives: use `fixtures/fake-acp-agent`. Install no service on the Mac.
- Never add a remote, push, tag, publish a release, or sign with a Developer ID without the maintainer asking.
- Never weaken a lint rule, check or test to get green.
