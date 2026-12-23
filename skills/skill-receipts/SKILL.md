---
name: skill-receipts
description: "Answers from the session log which skills this session loaded and whether it followed one, step by step, with quotes. Use when the user asks \"did you follow <skill>?\", \"did you use <skill>?\", \"which skills did you use?\", \"why didn't <skill> load?\", or asks for a skill receipt. Not for finding, writing or installing skills."
---

# Skill receipts

Answer from the log, not from memory. You are judging your own work, so assume you will be too kind to yourself: a step
counts as done only when you can quote the line that shows it.

## 1. Find the Skiller command

Use the first of these that works:

1. `skiller --version` prints a line with `github.com/isacssw/skiller`. Any other output is a different tool with the
   same name: don't use it.
2. This skill's real folder (follow the link) is `skills/skill-receipts` in a Skiller checkout: run
   `node <checkout>/src/cli.ts` in place of `skiller` (Node 24 or newer).
3. Neither: say that Skiller isn't on this computer and that it comes from https://github.com/isacssw/skiller. Offer to
   answer from this conversation alone, and call that answer unverified. Don't install anything unless asked.

## 2. Read the receipt

```bash
skiller session --current --json
```

It reads the log on this computer and sends nothing. What matters in it: `loaded` (skill, and how it came in),
`unmet` (skills the user named that never loaded, with `why` and `fix`), `offered` (how many skills you were shown), `timeline`.

If it finds no session, or its first prompts aren't the ones in this conversation, say so and stop. The log may lack
the last few seconds.

**"Which skills did you use?"** List `loaded` in order with how each came in, leaving out this skill, then each `unmet`
with its reason: `hidden` is "I was never shown it", `ignored` is "I was shown it and didn't load it", `unknown` is
"the log doesn't say". Say what helps, from `fix`: `install` is "it isn't installed for me", `asked-only` is "it loads
only when you type its command", `say-command` is "type its command to force it"; for `none` say nothing. Then stop.

## 3. Did you follow it?

If the skill isn't in `loaded`, the answer is no: say that and why, from `unmet` if it is there. Otherwise:

1. Open the skill's `SKILL.md` again and list its instructions, the ones this task called for. Leave out the ones whose
   condition never came up, and say that you did.
2. For each, find the line of this session that proves it: a command you ran and its output, an edit, something you
   wrote. Order counts: a test written after the fix does not prove "write the test first".
3. Mark it **done** (you have the quote), **skipped** (the session shows you didn't, or did the opposite) or
   **unclear** (no quote either way). No quote means unclear, never done.

## 4. Answer

Lead with the count, then the skipped steps, then unclear, then done:

```
tdd: 3 of 5 done, 1 skipped, 1 unclear

skipped  Run the test and watch it fail
         no run between writing the test and "Fixed the off-by-one"
unclear  Refactor once it passes
done     Write the failing test first
         "Write tests/pager.test.ts"
```

Quote the session word for word. Don't explain skips away; offer to do the skipped steps now. End by saying that this is
your own reading of your own work, and that `skiller followed <skill>` or the Skiller app gets a separate reading of it.
