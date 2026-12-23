# Skiller on Linux

Skiller runs on Linux as an AppImage, one per architecture: `Skiller-<version>-x86_64.AppImage` for x64 and
`Skiller-<version>-arm64.AppImage` for arm64. This page is how to install it, and what differs from the Mac.

## Install

Keep the AppImage in a folder you own, so an update can replace it. Download it and `SHA256SUMS` from
[GitHub Releases](https://github.com/isacssw/skiller/releases), then check it and run it:

```bash
mkdir -p ~/Applications && cd ~/Applications
# put Skiller-<version>-x86_64.AppImage (or -arm64; `uname -m` says which) and SHA256SUMS here
sha256sum -c --ignore-missing SHA256SUMS
chmod +x Skiller-*.AppImage && ./Skiller-<version>-x86_64.AppImage
```

It needs FUSE 3 (`fusermount3`, the `fuse3` package), which Ubuntu desktops have.

## What works

The skill map and everything on it work as on a Mac: Skills (how often your agents used each one; add, create, edit,
sync, drift, clashes, Undo), a skill's map and its scores, the Inbox, Team (pairing, sharing, suggesting changes),
Settings and ⌘K, which is **Ctrl+K** here. Drafting a check's prompts or a deep check with **T3 Code** works. Skiller calls the computer "this computer" instead of "this Mac".

## Checks and deep checks: no trials on Linux yet

Every agent Skiller runs for a check (each of "Does it fire?"'s six prompts) or a deep check (a trial, a reference
check, or drafting and proposing with an ACP agent such as
Claude Code or Codex) runs inside macOS `sandbox-exec`, with a profile that holds it to the trial's folder and to the
model API through Skiller's proxy (`src/engine/evals/sandbox.ts`). Linux has no `sandbox-exec`, and Skiller never runs
one of those agents without a sandbox. So on Linux:

- A skill's Check tab and the deep check say that Skiller has no sandbox for Linux yet and won't run trials here;
  Settings › Agent says the same under Sandbox, and claims nothing it would cover.
- Run, Re-check, Test draft, a reference check and drafting with an ACP agent are refused with that reason. Drafting with T3 Code
  still works, and runs made on a Mac or on the team server still show.

A Linux sandbox is the next step: bubblewrap (`bwrap`) can hold the files as `sandbox-exec` does, but the network rule
(only the trial's loopback ports and the proxy) needs its own design, and Ubuntu 24.04's AppArmor limits the user
namespaces it relies on. Until that is built and tested as the Mac's sandbox is (`tests/evals.test.ts`, "the
sandbox"), trials stay off rather than run unsandboxed.

Receipts (`skiller week`, `skiller session`) read logs and work the same. `skiller followed` and `skiller review` run
your agent, so on Linux they need T3 Code, which runs it on its own server: outside any sandbox, and Ctrl-C ends the wait,
not the turn.

## Updates

The AppImage updates itself from GitHub Releases as the Mac app does, after a click
([releasing.md](releasing.md#in-app-updates)). Keep it in a folder you own, such as `~/Applications`, so it can
replace the file in place. Otherwise **Show download** shows the checked file in your file manager, to move over the old
one.

## Notes

- **FUSE 3.** The AppImage uses the static runtime, which needs `fusermount3` (the `fuse3` package; Ubuntu desktops
  have it), not the `libfuse2` that Ubuntu 24.04 and later no longer install.
- **Chromium's sandbox.** Where unprivileged user namespaces are blocked (Ubuntu 24.04 and later), the AppImage's
  `AppRun` starts the app with `--no-sandbox`. The window loads only the app's own files.
- **No Keychain.** Skiller keeps no secrets in a keychain on either system: a paired team server's key is a file under
  `~/.skiller`, readable only by you.
- **Window.** Linux keeps your desktop's own title bar; the menu bar shows on Alt.
- **Not shipped yet:** a `.deb` or `.rpm`. T3 Code ships a `.deb` beside its AppImage; Skiller can add one once its
  updater knows how to update a package installed by `apt`.
