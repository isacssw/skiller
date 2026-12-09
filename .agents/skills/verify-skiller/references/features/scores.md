# Runs and score over time

## Sub-features

- Score strip (the map, above it): two aligned plots on one date axis, Completion (passed ÷ ran, errored apart) and Rubric (0–100, graded and unknown counts). Compact with Expand (axis, percent and run labels), Chart | Table. A dashed gap labelled with what changed where the cohort changes (`suite v2`, `model a → b`, `task set`), a ▲ tick with the skill's name where a skill changed revision, hollow points for partial runs, a ◇ for an incomplete rubric. Errored runs are in the table only. The primary action: Deep check, Review draft, Run deep check, View run.
- Table: run, date, suite version, status, completion (`7/8 · 1 errored`), rubric (`88 incomplete`), graded · ungraded · unknown, pass@3, pass^3, verdict (PASS, FAIL, PARTIAL, INCOMPLETE, ERRORED).
- Run inspector (click a point or a table row): counts, verdict and why, pass@3 and pass^3, compare with the previous complete run of the same cohort (changed revisions, completion and rubric was → now, flipped tasks) or "Not directly comparable: …", the tasks with their trials (each opens its transcript), "Task failed; stage unknown". The map marks skills CHANGED since that run under `Viewing run #N · Back to current`.
- Run view (the deep check's runs): Results (completion, rubric, pass@3 · pass^3, verdict, compare), the grid failures first with Validate and Move to regression, and in the transcript Agree / Disagree with a note on each model grade (kept in `runs/<id>/reviews.json`, the trial file never changes) and Add failure as task on a failed trial.
- Evidence: per skill untested · pass · fail · stale, from the latest run with a verdict of each approved suite that covers it. A skill's Check tab: its Deep check section (`Deep check · Multiple suites (2)`, one line per suite, Open run, Re-run when stale), and the Content tab (saving makes it stale; then Re-run).

## How to get to it (user POV)

Skills › bald-mode › Map › Open the map › bug-fix (the strip and the inspector). Skills › a skill › Check › Deep check › Open, then ← All deep checks for the runs.

## Driving it with control-skiller

`journeys/scores.mjs` seeds nine runs with known outcomes into the scratch home (`makeScoreHistory` in `tests/fixture-home.ts`; its comment lists each run's numbers), clicks Rescan, and asserts exact counts. It uses `relaunch()` to quit and start the app again on the same home, to prove Agree / Disagree survives a restart. Re-run starts a real run with the scripted agent and cancels it.
