# Does your agent use it? (a skill's Check tab)

The name is `CHECK_NAME` in `app/renderer/ui/check.logic.ts`; the tour's step 4 is labelled Test a skill.

## Sub-features

- Draft 6 prompts: the agent writes 3 requests that should load the skill and 3 that shouldn't, from the skill and the names of your others (read-only). Or Write my own; Edit later.
- Run the test, with the cap on its hover and in the ⓘ `About the check` (`check-cap`, `≤ 2 min each · ≤ $1`). Each prompt goes to your agent in an empty folder with only this skill installed, in the sandbox. No test repository, no Approve.
- With my other skills (`check-others`, off by default, then as the last run had it): the run installs every skill of yours (not built-ins) beside it, so it competes for the pick. A switch. The result's title (`check-result`) reads `<agent> · alone · $cost` or `<agent> · with your N skills`; before → after only between runs alike.
- Compare answers (`compare-open`, `Compare answers with and without it`, under a should prompt's open transcript): that prompt answered to the end twice, with the skill and without (`check-compare`, `[data-answer="with|without"]`, `answer-text`, `answer-meta`), then `Which is better? With · Without · Same` (`compare-pick`); the pick marks the row `helps` / `hurts` / `no difference` (`prompt-pick`). Stored in the check file; `Show answers` / `Hide answers` once it has run.
- The score: `4/6 right`, with `Used it 1 of 3 times it should · left it alone 3 of 3 times it shouldn't.` (and `N got no answer`), the agent and cost on hover; the lists are headed Should use it and Should leave it alone; each prompt's outcome (✓ used it, ✗ missed it, ✓ left it alone, ✗ used it, ! error); before → after only on the same prompts and agent, neither run with errors (`check-agent-changed` otherwise) and its transcript.
- Improve…: the agent proposes an edit from the misses; review the diff, apply (Undo after); one Re-check (the edit panel's `proposal-rerun`; `check-rerun` hides while it shows) reads `4/6 → 6/6 ▲ +2`.
- Cancel keeps the prompts that finished; a cancelled run is no score.
- Blocked (no agent that can run here, or no sandbox): says why, with Agent settings.
- Deep check under it, for coding skills or ones a suite covers: the old bug-fix eval, optional.

## How to get to it (user POV)

Skills › a skill › Check. The tour ends here on your most used skill.

## Driving it with control-skiller

`journeys/check.mjs` (architect: 4/6, then 6/6 after Improve); `journeys/onboarding.mjs` for the tour's check. Engine: `tests/checks.test.ts`; words: `tests/check-logic.test.ts`.

## Gotchas

- The scripted agent loads a skill when a 4+ letter word of the prompt is in the skill's description, so the first check is 4/6 and Improve (which adds the missed words) makes it 6/6.
- With the skill loaded, the scripted agent answers by it ("Following <skill>. <description> …"); without, "Here is a short answer, no skill needed." So Compare answers shows two different answers.
- Checks are stored in `~/.skiller/checks/<skill>.json`, last 20 runs and 12 comparisons; a check never writes to the skill.
- A re-opened Check tab shows the last view at once (no "Reading the check…" flash).
