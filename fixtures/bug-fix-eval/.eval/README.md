# bug-fix eval fixture

Skiller's fixture for the bug-fix workflow's eval (docs/product/plan.md section 4). A trial gets a fresh copy of
this folder without `.eval/`, made into a git repository with a local bare remote.

- `hidden/`: tests the agent never sees. The code grader runs them against the trial's final state.
- `reference/`: the reference solution, laid over a fresh copy: the fix and a regression test.

The bug: `page()` returns one item too many (`size + 1`).
