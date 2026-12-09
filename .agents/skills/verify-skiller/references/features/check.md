# Does it fire? (a skill's Check tab)

## Sub-features

- Draft 6 prompts: the agent writes 3 requests that should load the skill and 3 that shouldn't, from the skill and the names of your others (read-only). Or Write my own; Edit prompts later.
- Run, with the cap shown first (`6 prompts · ≤ 2 min each · ≤ $1`). Each prompt goes to your agent in an empty folder with only this skill installed, in the sandbox. No test repository, no Approve.
- The score: `4/6`, with `fires 1 of 3 · quiet 3 of 3`, time and cost; each prompt's outcome (✓ fired, ✗ missed, ✓ quiet, ✗ fired) and its transcript.
- Improve…: the agent proposes an edit from the misses; review the diff, apply (Undo after); Re-check reads `4/6 → 6/6 ▲ +2`.
- Cancel keeps the prompts that finished; a cancelled run is no score.
- Blocked (no agent that can run here, or no sandbox): says why, with Agent settings.
- Deep check under it, for coding skills or ones a suite covers: the old bug-fix eval, optional.

## How to get to it (user POV)

Skills › a skill › Check. The tour ends here on your most used skill.

## Driving it with control-skiller

`journeys/check.mjs` (architect: 4/6, then 6/6 after Improve); `journeys/onboarding.mjs` for the tour's check. Engine: `tests/checks.test.ts`; words: `tests/check-logic.test.ts`.

## Gotchas

- The scripted agent loads a skill when a 4+ letter word of the prompt is in the skill's description, so the first check is 4/6 and Improve (which adds the missed words) makes it 6/6.
- Checks are stored in `~/.skiller/checks/<skill>.json`, last 20 runs; a check never writes to the skill.
