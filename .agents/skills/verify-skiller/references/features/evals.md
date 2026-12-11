# Deep check

## Sub-features

- Deep check, optional, for coding skills (or ones a suite already covers); the quick check is "Does your agent use it?" ([check.md](check.md)). Set up from a map (its Deep check button), a skill (Check tab › Set up a deep check) or the list of deep checks. Opens its studio: the drafting agent's conversation on the left (read-only, collapsible, its questions as cards, "Ask the agent"), the suite on the right. The agent drafts; it never approves.
- The suite: tasks with SHOULD / SHOULD-NOT, REF OK / REF UNTESTED / REF FAILED, CAPABILITY / REGRESSION, prompt, expected outcome, fixture and reset, the mock PR script, code checks and reference; a rubric with weights, REQUIRED, five anchors and an unknown exit; trials per task, limits (minutes a trial, dollars a run, tools) and the pass policy. Edit a task inline, change trials and limits, remove a task, or ask the agent to revise.
- Test draft: a dialog shows the host, agent, model, sandbox, tools, limits and steps before anything starts; then each reference against its code checks and one trial to measure time and cost. Never counts; unknown says unknown.
- Approve: a summary first (target revisions, where it runs, tools, limits, pass policy, task counts, rubric, warnings, the full digest), then Approve binds that digest. An edit after approval makes the next version, a draft, with the v1 → v2 diff. A run refuses content that no longer matches its approval.
- Runs: Run one trial or Run all (tasks × k) of an approved version, in macOS sandbox-exec. The run view has the status, counts, spend, time, the task × trial grid (✓ pass, ✗ fail, … running, ! errored, · not run, – cancelled), the immutable manifest and Cancel (keep finished trials). Cancel leaves an interrupted, partial run that never counts as a pass; a restart marks a run it cut off the same way.
- Transcript: click a cell. Outcome, time, cost, code checks with details, grades with reasons, and the timeline (SETUP, SKILL loads, TOOL, REFUSED, PR events, CHECK, JUDGE).
- Settings: the built-in agent (T3 Code or an ACP agent: Claude Code, Codex, Gemini CLI, OpenCode, or one of your own in `~/.skiller/agent.json`), installed or what's missing, the model, and what the sandbox covers and doesn't.

## How to get to it (user POV)

Skills › bald-mode › Map › Open map › bug-fix › **Deep check**. Or Skills › a coding skill › Check › **Set up a deep check**. The studio's **← All deep checks** lists every suite and run.

## Driving it with control-skiller

`journeys/evals.mjs` on the fixture home with the scripted agent. It needs the offline profile's nested sandbox-exec allowance (control-skiller.mjs). Runs land in `<run>/home/.skiller/evals/runs/<id>/` (`manifest.json`, `state.json`, `trials/<task>--<n>.json`).
