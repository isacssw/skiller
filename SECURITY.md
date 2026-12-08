# Security policy

Skiller reads every agent skill on your Mac, links skills into your agents' folders, runs eval trials with a coding
agent you are signed in to, and can pair your Mac with a team server. Please report anything that lets someone get more
out of it than the README and [docs/server.md](docs/server.md) promise.

## Reporting a vulnerability

Report privately through GitHub: [**Security › Report a vulnerability**](https://github.com/isacssw/skiller/security/advisories/new)
on this repository (a private security advisory). Please don't open a public issue. Include what you did, what
happened, and the version or commit. Never include real tokens, skills you don't want public, or a real home folder.

You should get an answer within a week. Skiller is maintained in spare time, so there is no bounty and no SLA.

## In scope

- A trial escaping its `sandbox-exec` profile (`src/engine/evals/sandbox.ts`): reading or writing files or reaching
  the network beyond what that profile allows.
- Skiller writing outside `~/.skiller/` and the agent skill folders it manages, or deleting without the Trash and Undo.
- The team server (`src/server/`): a Mac that wasn't paired reaching it, a member doing an owner or admin action
  (`src/server/access.ts`), the server listening beyond `127.0.0.1` and Tailscale, or serving anything but team records.
- Pairing: the one-time code or the three words being bypassed, or the pinned certificate not being checked.
- A shared skill leaving the Mac with files its Share preview didn't list (`.env` files and secrets included).
- The in-app updater installing a build that doesn't match the release's `SHA256SUMS` and bundle ID.
- The app's bridge (`app/preload.ts`, `app/main/`) exposing more to the renderer than the screens need.

## Out of scope

- What a coding agent does inside a trial it was legitimately given, within the sandbox.
- Vulnerabilities in Claude Code, Codex, Cursor, T3 Code, ACP agents, their providers, Tailscale or GitHub; report
  those to them.
- The app being ad-hoc signed rather than signed with a Developer ID (a known limit, see docs/releasing.md).
