# Skill receipts: the plan being built

Skiller answers one question: **did my agent use my skill, and did it follow it?** Listing, syncing and "unused skill"
reports exist elsewhere (Claude Code's `/skill-doctor`, skill managers). What is missing is what happened in *your*
sessions, across agents, and a way from a miss to a proven fix.

## The loop

1. **Receipt** (free, from the logs): for a session, the skills the agent was shown, the ones it loaded and how, and the
   ones you asked for but never got, with why (hidden: not shown; ignored: shown, not loaded).
2. **Followed?** (asks your agent): the skill's instructions, each done, skipped or unclear, with a verbatim quote.
3. **Review** (asks your agent): prompts you typed that should have loaded a skill, and requests you repeat that no
   skill covers.
4. **Fix**: a missed prompt goes into the skill's own test; the test, the proposed edit and before → after already exist.

## Rules

- **Precision before recall.** A false alarm costs more than a miss. Every finding quotes the session word for word, and
  Skiller drops one whose quote is not in the log. You can mark a finding wrong; it is never shown again.
- **You are not your agents.** Sessions another agent started are counted, never listed as yours or read by the review.
- **"Asked" skills are not unused.** A skill with `disable-model-invocation: true` loads only when you name it. It is
  never called quiet, never a miss, and its test does not ask whether the agent picks it.
- **Private.** Receipts never leave the computer. What outlives the logs is each skill's name and its last load. The
  reviews send prompts only to the agent you picked, after you press the button that says so.

## Who owns what

| Part | Files |
| --- | --- |
| Log parsers, facts, transcript | `src/core/sessions.ts` (and `src/core/usage.ts`, which it replaces) |
| Receipts, usage, history | `src/engine/receipts.ts` |
| Followed, review, findings | `src/engine/session-review.ts`, `followed.logic.ts` (what of a long session is read), `redact.ts` |
| Command line, `npx` bundle, card | `src/cli.ts`, `src/cli/`, `scripts/build-cli.ts` |
| Sessions screen, Skills list | `app/renderer/screens/sessions/`, `app/renderer/screens/skills/` |

The contract is `src/engine/types.ts` ("Sessions") and `src/core/sessions.ts`.
