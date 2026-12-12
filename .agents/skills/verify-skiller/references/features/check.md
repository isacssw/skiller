# Does your agent use it?

Level 1 of a skill's Test tab. Open architect, choose Test: `Test it · ≤ $1` drafts six requests and runs them in one click. The scripted agent answers four of six right (`check-score` 4/6, `check-split`). Open a request's transcript (`check-transcript`). Choose Fix it, read the diff and apply it: the test runs again on its own, and the new score shows `vs last run ▲ +N` (`check-delta`) with Undo.

Run `journeys/check.mjs` and `journeys/edit-proposal.mjs`, each on its own fixture home. Keep hand-written prompts (`Write my own`), the `With my other skills` switch and the Re-check offer after a manual edit covered.
