# Sessions

## Sub-features

- The answer: `8 of 14 sessions used a skill`, for 7 or 30 days, and one line for the sessions your agents started.
- **Needs a look**, only when there is something. An ask that went nowhere names its real reason and goes to the fix: not installed for that agent (`Add to Codex`, its Agents tab), loads only when asked (`Let the agent load it by itself`: a preview that takes out one line, with Undo; where Skiller can't make that change, the editor at that line), or shown and not loaded (`Test it`, its Test tab). One the same agent loaded later, or that nothing hides any more, is over.
- The list: sessions you started, newest first, by day, with the skills each loaded and a blood chip for one you asked for and never got. After a check, `2 skipped`; while one goes, `checking`, also with the drawer closed.
- One session: what happened in order (long runs of prompts folded), and what the agent was shown (folded).
- **Did it follow the skill?** Until a session was checked, one line under the answer leads to the newest that loaded a skill (`Check the latest`, which puts the focus on its Check button and sends nothing). `Check` sends that session and the skill to your agent: each instruction done, skipped or unclear. Skipped ones come first and open, with why; done ones wait behind `Show N done`. Skipped leads to `Make the skill clearer`, the edit proposal with the skipped steps filled in; not for a project's or a plugin's skill, which is not the one in your home. `Check again` keeps the answer there while it runs, under `From the last check`, and when it fails or is cancelled.
- **Find missed skills** says which agent reads which prompts, over the days the page shows, before it sends them. One that can't start says why right there. A miss goes into that skill's test (a first one gets six more from your agent), a repeat into New skill, and `Not right` hides either for good.

## How to get to it (user POV)

Open Skiller: Sessions is the first screen when Claude Code or Codex keeps session logs here. ⌘1 from anywhere.

## Driving it with control-skiller

`journeys/sessions.mjs`, at 1440x900 and `VERIFY_VIEWPORT=1000x760` (the drawer covers the list there: close it before the next row). It clears the fixture's logs and writes its own.

## Gotchas

- The scripted agent finds a miss when a prompt shares a word of six letters or more with a skill's description, and a repeat when a prompt comes back word for word in three sessions. Seed prompts with that in mind.
- A one-word skill name counts as asked for only beside the word "skill" (`use the orphan skill`), or as `/orphan`.
