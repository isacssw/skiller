# Contributing to Skiller

Thanks for trying Skiller. It has one maintainer, so review time is the bottleneck, not ideas or code. Reviewing a PR
usually takes more effort than writing it. The rules below keep that manageable.

The most useful things you can send, in order:

1. **Bug reports from real use.** See [Reporting a problem](#reporting-a-problem).
2. **Help closing things.** Point out duplicates, say when an open bug no longer happens on the latest version, and
   test open PRs. A comment on an existing PR is always better than a second PR for the same thing.
3. **Bug fix PRs.** See [Rules for a PR](#rules-for-a-pr).

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md). Security problems go to
[SECURITY.md](SECURITY.md), never to a public issue.

## What we don't take as unsolicited PRs

Open an issue to discuss these instead. A PR for one of them without the maintainer asking for it will be closed.

- New features or changes to how Skiller behaves, even when the PR calls them a fix
- New agents, skill locations or eval graders (the design comes first)
- UI overhauls, or changes to the look in [docs/design/style.md](docs/design/style.md)
- The app on platforms other than macOS, architecture rewrites or plugin systems
- Wide refactors, formatting passes or dependency bumps (Dependabot opens security updates; other bumps are the
  maintainer's call)

## Reporting a problem

Search the open and closed issues first. Then open an issue with the **Bug report** template, one problem per issue.
Before pasting output, remove tokens, names, home folder paths and the contents of skills you don't want public.

Ideas go in a **Feature request** issue. Describe the problem you have, not only the solution.

## Rules for a PR

These apply to every PR from outside, drafts included. A PR that follows them can still be closed: a review or a merge
isn't owed.

- **Fix a bug:** a crash, a regression, something that doesn't work the way the README or `docs/` say, or a real
  performance problem. A small fix for an obvious bug needs no issue; for anything larger, link the issue.
- **One problem per PR,** with everything the fix needs: code, tests, docs and a `CHANGELOG.md` line under
  `## Unreleased` if a user would notice. Cleanups and a second fix go in their own PRs.
- **Show that it works.** Say how you found the bug, how you checked the fix and what you saw. "Tests pass" on its own
  isn't evidence. For a change in the app, add before and after screenshots to the PR description (upload them, don't
  commit them, and don't show your real skills or home folder). If a coding agent wrote the change, say which one and
  which model.
- **Two open PRs per person** at most.
- **Keep it mergeable.** A PR that still conflicts with `main` after 14 days with no activity is closed.

## Development setup

You need a Mac (Apple silicon or Intel), Node.js 24+ and pnpm (`corepack enable pnpm`). Tests need no agent, no network
and no real skills: they build a fake home with `tests/fixture-home.ts` and use the scripted agent in
`fixtures/fake-acp-agent/`.

```sh
git clone https://github.com/isacssw/skiller.git
cd skiller
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm check       # types for src, app and the renderer, then pnpm lint
pnpm test        # node --test tests/*.test.ts against a fake home
pnpm app:dev     # build and run the app from the checkout
```

If `pnpm` isn't found after `corepack enable pnpm` (common with nvm), run commands as `corepack pnpm …`. If Electron's
download was skipped (a second checkout or a git worktree), run `node node_modules/electron/install.js` once.

`pnpm lint` is oxlint (type-aware), the repository rules in `scripts/lint-repo.ts`, the personal-information scan in
`scripts/scan-private.ts` and knip (unused files, exports and dependencies). There is no separate formatter: follow the
style of the file you change, and `.editorconfig`.

To see a change in the real app, the `verify-skiller` skill drives it with Playwright on a seeded fake home, offline:
[.agents/skills/verify-skiller/SKILL.md](.agents/skills/verify-skiller/SKILL.md).

### Build the app

```sh
pnpm app:package   # release/Skiller-<version>-arm64.dmg
pnpm app:smoke     # opens the packaged app, waits for the skill map, quits: 0 = ok
```

For an Intel Mac: `pnpm app:build && pnpm exec electron-builder --mac --x64`. On Linux, `pnpm app:package:linux` builds
the AppImage for the machine's architecture (add `--x64` or `--arm64`), and `xvfb-run -a release/Skiller-*.AppImage --smoke`
smoke-tests it without a display ([docs/linux.md](docs/linux.md)). Releases: [docs/releasing.md](docs/releasing.md).

## Layout

| Path | What |
|---|---|
| `src/core/` | Scans and parses skills, installs and workflows. Read-only, plain Node. |
| `src/engine/` | `createEngine({ home })`, the one API the app, the CLI and the team server call; evals, the built-in agent and the team client. |
| `src/server/` | `skiller server`, the headless team server ([docs/server.md](docs/server.md)). |
| `src/cli.ts`, `src/cli/` | The `skiller` command (`pnpm skiller …`, [docs/cli.md](docs/cli.md)). |
| `app/` | The Electron app: `main/` (the engine behind one IPC channel), `preload.ts`, `renderer/` (React). |
| `fixtures/` | The repository eval trials run on, and scripted stand-ins for agents and the `t3` and `claude` commands. |
| `tests/` | `node --test` suites, against a fake home. |
| `scripts/` | Repository rules, the personal-information scan, icon rendering, the npm bundle and release helpers. |
| `skills/skill-receipts/` | A skill to install: an agent answers "did you follow it?" from its own receipt. |
| `docs/` | Design, product plan, the team server and releasing. |
| `.agents/skills/verify-skiller/` | The skill that drives the app to prove a change ([AGENTS.md](AGENTS.md) explains the layers). |

## Code rules

`pnpm check` enforces most of them: erasable TypeScript only, `.ts` extensions in imports, no unhandled promises, which
folder may import which, no unused code, and the repository rules. CI also scans every commit for secrets (gitleaks)
and personal information. The rest:

- Never commit real names, emails, home folders, hostnames, tokens or screenshots of your own skills. Use the
  placeholders the tests use: `/Users/you`, `fixture@example.com`, the sample people Ana, Ben and Cal, `acme`.
  If a word is private to you, add it to `.private-terms` (git-ignored) and `pnpm lint:private` checks it too.
- Follow [docs/design/style.md](docs/design/style.md) for anything the app shows.
- Update the README or `docs/` when behaviour a user sees changes, and add a line to `CHANGELOG.md`.

## How a PR gets in

1. Fork the repository and branch off `main`: `type/short-kebab-description`, such as `fix/drawer-rescan`.
2. Open a PR with a [Conventional Commit](https://www.conventionalcommits.org) title, `type(scope): subject`, and fill
   in the template. The `PR title` check enforces it, and that a `feat` or `fix` adds a `CHANGELOG.md` line.
3. The `check` (types, lint, secret and personal-information scans, tests) and `app` (packages the app and
   smoke-tests it) jobs must pass.
4. The PR needs the code owner's approval. It lands as one squash commit whose message is the PR title.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
