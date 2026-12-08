<!--
Read CONTRIBUTING.md first. Skiller has one maintainer: unsolicited feature PRs are
closed, and following the rules doesn't guarantee a review or a merge.
One problem per PR. The title becomes the commit on main, so it must be a
Conventional Commit: type(scope): subject, lowercase, no trailing period, 72
characters at most, such as "fix(skills): keep the drawer open after a rescan".
Types: feat, fix, perf, refactor, docs, test, build, ci, chore, revert.
-->

## Problem

<!-- The bug in a sentence or two: what you expected, what happened, and how to reproduce it. -->

## Change

<!-- How this fixes it. If it touches several layers (core, engine, server, app), say why the fix needs each. -->

## Scope

<!-- Link the issue that shows the bug. For a small fix of an obvious bug, say why it needs no issue.
If the maintainer asked for this PR, link the request. -->

## Verification

<!-- The tests you added or ran and what you checked in the app, with what you saw. "Tests pass" alone isn't enough.
Say what you couldn't check. For app changes, upload before and after screenshots here (a verify-skiller drive on the
fixture home is ideal); don't commit them or show your real skills or home folder. -->

- [ ] `pnpm check` and `pnpm test` pass
- [ ] No real names, emails, home folder paths, hostnames or tokens in code, tests or screenshots (`pnpm lint:private`)
- [ ] README or `docs/` updated, and a `CHANGELOG.md` line under `## Unreleased`, if a user would notice the change

<!-- If a coding agent did the work, end with the agent and model. -->
