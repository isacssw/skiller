# Does it do the job?

Level 2 of a skill's Test tab (`data-testid="work-test"`, under the quick test). `Test the work` (`work-draft`) has the agent draft three tasks, each with a title, a prompt and `Done when` (`Task N title`, `Task N prompt`, `Task N done when`), and where it runs: `An empty folder · the judge decides`, or `On bug-fix-eval · its tests run too` for a skill about code. An edit offers Save (`work-save`) and Discard; Run waits until it is saved. Run reads `Run 3 tasks · ≤ $3` (`work-run`), the cap in full under it (`work-cap`), and is the approval: there is no Approve, rubric, threshold or trials control. `Without the skill` (`work-run-without`) is one opt-in click with its own result. `Change them with the agent` (`work-chat-link`) opens the drafting chat (`work-chat`), where a request rewrites the last task.

Running opens the full-width result in Tests (see [tests.md](tests.md)); `Open <skill>` brings it back to the drawer as `work-result-with` and `work-result-without`, each with `work-score` (`3/3 done`), `work-vs` and Open. After the skill changes, `work-edited` says `Edited since. Run again.`

Run `journeys/work-test.mjs` (grill-me, the scripted agent): draft, edit and save a `Done when`, relaunch and resume from Tests › Drafts waiting, the chat link, Run with the cap, the result in the drawer, and Without the skill.
