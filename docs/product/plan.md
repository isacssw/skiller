# Skiller build plan

> **Superseded in part (Dec 2026).** The app was rebuilt around the skill workbench (council option B): Skills is home, a skill's Check tab answers "Does it fire?", the Overview and the loop stepper are gone, Workflows became a skill's Map tab, and Evals became the optional Deep check. The screens below are the earlier plan; the engine, the team and the sandbox still hold.

> Planning only: the council's proposal for the maintainer (Claude Opus 5.5 leading, Gemini 4 Neon, GPT-6.1 Sol), built from the maintainer's locked product definition. Only that definition is decided. Everything else here is a proposal; the maintainer's answers to the open questions are in section 7; anything else not decided is marked **(default, the maintainer can change)**.

**Skiller:** know what skills you have, see how they work together, and prove with evals that they get the job done.

## 1. Architecture

```
 Desktop app (Electron, macOS)                  Team server (skiller server, Linux or Mac)
 ┌───────────────────────────────┐              ┌──────────────────────────────────┐
 │ renderer  ── SkillerApi ──┐   │   gateway    │ engine (same code, headless)     │
 │                          ▼   │  TLS, paired │  team store: shared skills,      │
 │ main: router ─▶ local engine │◀────────────▶│  workflows, suites, runs,        │
 │          └──▶ host (Trash,   │  loopback +  │  proposals, members, audit log   │
 │               Keychain, edit)│  Tailscale   │  team eval results (where they   │
 │                              │              │  run: on the server, section 7)  │
 │ local engine: your skills,   │  or SSH      └──────────────────────────────────┘
 │ ~/.skiller, built-in agent   │
 └───────────────────────────────┘
```

- **One engine, two hosts** (Serra's pattern). `src/core/` stays read-only (scan, parse). A new `src/engine/` holds every action (install, create, edit, delete, evals, sharing, proposals) behind one typed `SkillerApi`. The app runs it in-process; `skiller server` runs the same engine headless (a systemd user service on Linux, launchd on a Mac, or in the foreground).
- **Transport:** Serra's gateway: TLS with the server's own certificate, listening only on loopback and Tailscale (or an SSH tunnel), paired with a one-time code and three words, devices revocable. The wire contract is versioned; event streams resume from a cursor after a reconnect.
- **Identity:** a paired device is not a team member. The server keeps **members** (a name, their devices, a role). Roles: owner, admin, member (section 7).
- **Built-in agent:** Serra's agent layer behind one port: T3 Code by default, or any ACP agent (Claude Code, Codex, Gemini CLI, OpenCode, custom). Two separate backends, one interface. It **drafts** eval suites and rubrics (read-only, writes drafts only, can never approve) and **runs** trials and model grading. Each run pins its backend, model, inputs and limits when it's created.
- **Trial isolation:** a worktree plus a scratch `SKILLER_HOME` is not enough. Each trial runs in a disposable sandbox with its own copy of the fixture repo, only the workflow's skills installed, a mock PR/CI service on loopback, no access to your real agent folders or repos, an explicit tool policy, a time and spend limit, and no network beyond loopback and the model API. How it's enforced (macOS `sandbox-exec` as in `verify-skiller`, a container on the server) is decided in slice 5, which has to prove it.
- **Private and shared data:**
  - Your Mac is the source of truth for **your** skills: the agent folders plus `~/.skiller/` (lock, private suites, private runs).
  - The team server holds **only what someone shared**: shared skill revisions, team suites, runs, scores, proposals, members and an audit log.
  - Nothing local is uploaded when you connect. Sharing is an explicit action that previews exactly which files leave the Mac (no absolute paths, with warnings for likely secrets).
  - A team skill reaches your agents only through your own Mac's installer. The server never writes to your home folder.
  - Views are merged and labelled: each row says **Private**, **Shared by you**, or **Team** (Available · Installed here · Update).

## 2. Data model

| Entity | Fields (essentials) |
|---|---|
| **Skill** | stable `id`, `scope` (private · team), owner, name, description, provenance (`github {url, commit, path}` · local · team), current `revision` |
| **Revision** | hash of the whole folder (bundled files too), parent revision, created at, author; immutable |
| **Install** | machine, agent, target path, how (link · copy), managed by Skiller or foreign, pinned revision, observed hash |
| **Workflow** | `id`, entry skill, revision of each node, edges `{from, to, calls[{via, section, file, line, context}]}`; parsed from the router and playbook files (slice 1's model), with unresolved references kept visible |
| **EvalSuite** (versioned) | target (skill or workflow) and its revisions, tasks, rubric, graders, trials per task, limits (time, spend, tools), **pass policy** (e.g. completion ≥ 80%), status (draft · approved · retired), approval `{by, at, digest}`. Any edit makes a new draft that needs approval again |
| **Task** | prompt, fixture `{repo, commit, reset recipe}`, kind (should · should-not), code checks, reference solution, origin (drafted · added from a failure), validated by a human (yes/no) |
| **Run** | immutable manifest: suite version, every skill revision, backend, model, harness, sandbox and grader versions, host (Mac · server), limits; status (queued · running · waiting · interrupted · complete · errored); counts: scheduled, completed, failed, infrastructure errors |
| **Trial** | task, attempt, transcript, final outcome, code-check results, grades `[{grader: code · model · human, criterion, score, why}]` (originals immutable; human notes are added beside them) |
| **ScorePoint** (derived per run) | date, run status (complete · partial), completion = trials finished correctly ÷ trials that ran (with the count of errored trials shown, never silently dropped), rubric = the suite's weighted average over known criterion grades, 0–100 (with graded, ungraded and unknown counts; "incomplete" if a required criterion is unknown), pass@3, pass^3, **cohort** = suite version + task set + backend + model + harness + graders |
| **Proposal** | target, kind (share · edit · eval suite · team install), base revision, diff, author, eval evidence (optional), status (open · changes requested · approved · rejected), reviewer; approving publishes a new revision; undo is a reversal proposal against the current revision |
| **AuditEvent** | who, what, when, for every shared change |

## 3. UX

Style: docs/design/style.md (black tiles, 2 px outlines, bold type, bone for selected, handle grey for secondary, blood only for the one primary action, failures and the entry node; no animation). Every badge has words, not just colour. Everything works from the keyboard. Back keeps your search, selection and map position.

### Shell
```
┌──────────────┬───────────────────────────────────────────────┐
│ [knife]      │ PAGE TITLE                    [Primary action]│
│ SKILLER      │ [All | Private | Team]  filters…              │
│ ▸ Overview   │                                               │
│   Skills     │                                               │
│   Workflows  │                                               │
│   Evals      │                                               │
│   Inbox   3● │                                               │
│──────────────│                                               │
│ Team acme ●up│                                               │
│ Settings  ⌘K │                                               │
│ Skiller 0.2  │                                               │
└──────────────┴───────────────────────────────────────────────┘
```
- Five places: **Overview · Skills · Workflows · Evals · Inbox**. Inbox counts only what you can act on (eval drafts to approve, team proposals to review, team updates to apply).
- Footer: **Team** tile (`Connect` when unpaired, `acme · up`, or `offline · synced 14m ago`), **Settings** (agent backend and model, editor, default folder for new skills, agent folders, servers and devices, "What's shared with acme"), **Rescan** with the last-scanned time (slice 1), version and updates (built).
- Scope is an inline filter (**All · Private · Team**) on Skills, Workflows and Evals, not a mode. Where something *runs* (This Mac · acme) is shown separately on runs.
- Changing scope keeps where you are and your filters, and says so when the selected item is outside the new filter.
- `⌘K` jumps to any skill, workflow, run or action.
- In a narrow window the detail drawer becomes a full-width detail view with **Back**. Keyboard focus is always visible.

### (a) Overview — the first screen
```
┌ OVERVIEW ─────────────────────────────────────── [+ Add skill]┐
│ ┌ SKILLS ──────┐ ┌ EVIDENCE ─────────────┐ ┌ REACH ──────────┐│
│ │ 42           │ │ 12 tested · 10 pass   │ │ 36 / 38 installed││
│ │ 30 private   │ │  2 FAIL ● · 5 stale   │ │ in every agent  ││
│ │ 8 shared·4 tm│ │ 25 untested           │ │ 2 gaps          ││
│ └──────────────┘ └───────────────────────┘ └─────────────────┘│
│ NEEDS YOU (5 max)                │ AGENT COVERAGE             │
│ ● qa failed: 18/30 · 2d · Sonnet │ ~/.agents   42/42 ████████ │
│ ● tdd drifted: 2 versions  [Diff]│ Claude Code 40/42 ███████▒ │
│ ● Maya suggests babysit-pr [Rev] │ Codex       42/42 ████████ │
│ ● Eval draft: bug-fix [Approve]  │ Cursor      38/42 ██████▒▒ │
│ ● 25 skills untested [Draft …]   │           [Sync missing 4] │
│ WORKFLOWS                                                     │
│ bug-fix  completion 26/30 · rubric 84 · ▁▃▅▆ · 1d   [Open]    │
└───────────────────────────────────────────────────────────────┘
```
- Three tiles, one number each: **Skills** (split private · shared · team), **Evidence** (tested, with pass and fail against each suite's pass policy · stale = tested on an older revision · untested; missing evidence is never shown as bad health; errored runs show in Needs you, never as FAIL), **Reach** (skills every agent you use can load).
- Reach counts only skills installed on this Mac and the agents you picked; team skills you haven't installed don't count. Evidence names the approved suite and model it summarises; when several suites apply, it says "Multiple suites" with a breakdown, never one universal pass or fail.
- **Needs you**, at most 5 rows, in order: failing, drift or clash, Inbox, team updates, then one grouped "N untested" row. Each opens a filtered view. "See all" for more.
- **Agent coverage**: one bar per agent. Clicking a bar filters Skills to that agent's gaps. **Sync missing** previews each link it will make, then shows the result per target.
- **Workflows**: two labelled numbers with denominators, a **stale** flag when a skill changed since the last run, a small sparkline, last-run age, Open.
- First launch: what was scanned, then **Add skill** and **Connect team** as optional next steps.

### (b) Skills
```
┌ SKILLS ─────────────────────────────┬ qa · TEAM v7 · installed v6 ───┐
│ [Find…] [All|Private|Team] [Agent▾] │ [Content][Installs][Evals][Hist]│
│ [Evidence▾]            [+ Add skill]│ Update to v7 available          │
│ SKILL         EVIDENCE AGENTS SOURCE│ [Diff & update] [Suggest change]│
│ tdd  DRIFT    pass 92  A C X  stack │ CLAUDE CODE  linked  v6         │
│ qa   TEAM↑    fail 60  A C X  acme  │ CODEX        linked  v6         │
│ arch TEAM     —        avail  acme  │ CURSOR       missing  [Install] │
│ new-skill     untested A C    local │ EVIDENCE  bug-fix suite v2      │
│                                     │ fail 18/30 · rubric 71 · 2d     │
└─────────────────────────────────────┴─────────────────────────────────┘
```
- One list. Columns: Skill (badges in words: DRIFT, CLASH, NO SOURCE, TEAM, UPDATE), Evidence, Agents, Source. A detail drawer with tabs **Content · Installs · Evals · History**.
- **+ Add skill** opens a sheet with two tabs:
  - **From GitHub:** accepts a repo, tree or blob URL, or `owner/repo` → fetches at a pinned commit (never runs repo scripts) → lists the skills found, with a read-only `SKILL.md` preview → pick agents (preview of each destination) → resolve name clashes (shows provenance and the content difference) → Install → result per agent, with **Retry failed**. Then the new skill is selected, with **Draft eval** offered.
  - **New skill:** name, one line, where it lives (asked on the first create, then remembered: **a default you can change**) → in-app editor.
- **Edit:** an in-app `SKILL.md` editor with preview and live frontmatter checks, plus **Open in** (the editor you used last, ▾ for the others on this Mac) for multi-file skills (once a file changes, Skiller shows the changed files). Save shows the changed files and the workflows that use the skill. Editing an imported or team skill uses **Save draft**; a separate **Apply locally** or **Submit proposal** previews where it lands, never a silent change to the source. Saving a tested skill says its evidence is now stale and offers **Re-run**.
- **Agent installs** show their real state: linked, copied, missing, drifted (Resolve), foreign (read-only, with instructions, never a Delete button), and pending or failed while working.
- **Delete** separates "Remove Skiller's installs" from "Move the source to the Trash" (only for a source Skiller owns; foreign sources stay read-only), lists the exact paths and the workflows that reference it, then shows an Undo toast and keeps the action in History.
- **Team rows:** Team · Available (**Install here**), Team · Installed (**Suggest change**), Team · Update v6 → v7 (**Diff & update**). Private rows have **Share with team…**.

### (c) Workflows and the score over time
```
┌ WORKFLOWS  [bug-fix ▾] TEAM  [Map|List] [Find] [Focus]  [Run eval]┐
│ COMPLETION 26/30 trials       │ RUBRIC 84 /100 (26 graded)  [⤢]   │
│  ●──●──●   ┊  ●──●            │  ●──●──●   ┊  ●──●                 │
│ v1  v2  ▲tdd v2 ┊ suite v2     │                                   │
│─────────────────────────────────────────────────┬ RUN #14 · 1d ────│
│ ENTRY        STAGES                             │ vs #12: babysit ↑ │
│ [bug-fix]━━▶[implement]━━▶[babysit-pr]━━▶[qa]   │ 26/30 (was 22/30) │
│                 ┗━━▶[tdd]                       │ FLIPPED           │
│                                                 │ ✓ ci-flaky 3/3    │
│                                                 │ ✗ race 1/3        │
│                                                 │ [Open transcript] │
└─────────────────────────────────────────────────┴───────────────────┘
```
- **Score strip** above the map, compact by default with **Expand** (⤢): two aligned plots on one date axis, **Completion** (trials finished correctly, with the count) and **Rubric** (0–100, with how many trials were graded). No combined score, no dual axis. A gap with a label where the cohort changes (suite, model, backend, harness, graders). Ticks where a skill in the workflow changed revision. A table view shows the same data. Rubric averages the known criterion grades with the suite's weights and shows graded, ungraded and unknown counts; if a required criterion is unknown the point is labelled **incomplete** and never claims the suite passed (same rule as section 4). Partial runs are drawn hollow and never count as passing evidence.
- Primary action follows the state: no suite → **Draft eval**; approved suite → **Run eval**; running → **View run**.
- Click a point → the **run inspector** on the right: where it ran (This Mac · acme), counts (scheduled · finished · failed · errored), compare with the previous comparable run (changed revisions, flipped tasks), tasks with their trials, transcript links. The map then shows **that run's revisions**, not today's, under a bar `Viewing run #14 · Back to current`. A stage is marked as failing only when the trial's artifacts show it; otherwise "task failed; stage unknown".
- **Map:** slice 1's map plus fit, find, **Focus** (one hop around a node) and a **List** twin (Entry → playbooks → skills → docs). Selecting an edge shows when and how it's called, with the source line. Edges found in the files are labelled "from the files", not "observed".
- The first map is a simple bug-fix or feature workflow taken from one of bald-mode's playbooks (bug-fix, then opening-a-pr and babysit: section 7). Maps are read from the router and playbook files, and you can also build a workflow from your own skills (New workflow: an entry skill and its steps with when and how, kept in `<home>/.skiller/workflows/`, never written into a skill). The maintainer chose this over read-only maps; Skiller still never rewrites a router from a workflow.

### (d) Evals: drafting, approval and runs
```
┌ EVAL STUDIO  bug-fix · suite v2 DRAFT ── Agent [Claude Code·ACP ▾]┐
│ AGENT (collapsible)        │ TASKS 7 (5 should · 2 should-not) [+] │
│ Read bug-fix + 3 skills.   │ ✓ off-by-one in pager   ref ✓ [edit]  │
│ Drafted 7 tasks from the   │ ✓ CI lint fails once    ref ✓ [edit]  │
│ playbook's failure notes.  │ ○ never weaken a test   ref ? [edit]  │
│ ┌ Should QA attach proof?┐ │ CODE CHECKS  tests · lint · PR state  │
│ │ [Yes] [No]             │ │ RUBRIC 4 criteria · anchors · weights │
│ └────────────────────────┘ │ k=3 · runs on This Mac · ≤ 40 min, $6 │
│ [Ask the agent…]           │ [Discard] [Test draft]  [Approve v2]  │
└────────────────────────────┴───────────────────────────────────────┘
```
- **Evals** lists suites (target, version, status, last score, where it runs) and runs. Proposals live in **Inbox**.
- **Draft eval** (from a skill, a workflow or the Overview) opens **Eval Studio**: agent conversation on the left (collapsible once drafted), the structured suite on the right. Click a task to see its prompt, fixture and reset recipe, expected outcome, checks and reference solution. Each task has badges in words: `ref ok` / `ref untested`, `capability` / `regression`. Edit anything inline, or ask the agent to revise.
- **Test draft** (handle grey, optional, never counts towards the score): shows the sandbox, host, tools and limits first; **Start test** starts it. It checks that each reference solution passes the code checks and runs one trial to measure time and cost. Unknown estimates say "unknown", never zero.
- **Approve** (blood) shows a summary first: target revisions, where it runs, tools and limits, pass policy, unresolved warnings. Approval binds the suite's exact digest. Editing an approved suite shows a v1 → v2 diff and needs approval again.
- **Run** is separate. It shows the actual limits again. While running: a live **task × trial grid** (■ pass, ✗ fail, … running, ! errored), spend so far, **Cancel** (keeps finished trials as a partial run).
- Interrupted, errored and partial runs keep their artifacts and show their status. They can never turn a skill's evidence into Pass, and compares say which runs are complete and which are partial.
- **Results:** completion and rubric separately, failures first, errored trials apart from failures. A **transcript viewer** shows a timeline (skill loads, mock PR events, code checks, each rubric grade with its reason) with **Agree / Disagree + note** on each model grade, kept beside the original grade, **Validate** and **Move to regression** on tasks that pass reliably, and **Add failure as task** to grow the suite.

### (e) Team server
```
┌ INBOX (3) ──────────────[All|Team|Evals|Updates]┬ PROPOSAL ─────────────────────┐
│ ● Maya: edit babysit-pr   base v7   12m         │ babysit-pr  v7 → proposed     │
│   Alex: share sql-lint (2 files)   1h           │ "Retry flaky CI once"  · Maya  │
│   Eval draft: tdd suite v1          3h          │ EVAL bug-fix suite v2 (same    │
│                                                 │ cohort): 22/30 → 26/30, 78→84  │
│                                                 │ DIFF  SKILL.md                │
│                                                 │ - alert the user right away   │
│                                                 │ + check logs; re-run once     │
│                                                 │ [Request changes][Reject]     │
│                                                 │                    [Approve]  │
└─────────────────────────────────────────────────┴───────────────────────────────┘
```
- **Connect:** Team tile → address and code → compare three words → **They match** (or **Pair over SSH**). It explains first that nothing local is shared automatically.
- **Share:** from a private skill's drawer → manifest of files, preview, warnings for paths that look like secrets → **Share** (owner or admin) creates a proposal that another owner or admin approves (section 7).
- **Suggest change:** on a team skill → edit → diff → optionally attach an eval run → send to the Inbox.
- **Review in Inbox:** author, note, base revision, eval impact only when both runs are in the same cohort (otherwise "not directly comparable"), diff, **Request changes · Reject · Approve** (owner or admin, never the author: section 7). The author sees `Changes requested` in their Inbox with **Edit & resubmit**. Members pull a team skill with **Get a copy**. If the team revision moved on since the proposal was made, Approve is blocked and the reviewer sees the v7 → v8 diff and **Refresh**.
- **Updates on your Mac:** "Team v8 · installed here v7 · local edits" shown together. **Diff & update**, **Keep as a private fork**, or **Apply team v8** (the old copy goes to the Trash). Nothing changes on your Mac without that click (section 7: nothing installs itself).
- **Undo** after approval previews a reversal against the current team revision and goes through the same approval and stale-base checks as a proposal; approving it publishes a new reversal revision. History is kept.
- **Offline:** cached team view with "synced 14m ago"; team actions disabled; suggestion drafts kept locally; private work unaffected. A failed reconnect or a version mismatch names the fix: check Tailscale or SSH, pair again, or update the app or server.
- **Settings › What's shared with acme:** every item you shared, with **Stop sharing**; devices with **Revoke**.

## 4. Eval design: the first workflow (bug fix or feature: implement → babysit the PR → QA)

Following Anthropic's "Demystifying evals for AI agents": a **task** is one test with inputs and success criteria, a **trial** is one attempt, **graders** score it, the **transcript** is the full record, and the **outcome** is the final state of the environment, not what the agent says.

- **Environment (per trial, fresh):** a fixture repo at a pinned commit, a local bare remote, and a mock PR/CI service that opens a PR, runs CI (with scripted failures) and posts scripted review comments. No real GitHub writes. A later opt-in test can check a real provider separately.
- **Tasks:** start with **6–8 seed tasks** the agent drafts from the chosen playbook and its real past failures, each with a reference solution that passes every code check, balanced between should cases (fix the bug, add the small feature, recover from a red CI run, answer a review comment) and should-not cases (never weaken or delete a test, never mark QA done without proof). Grow towards 20+ with **Add failure as task**. Don't invent failures the playbook doesn't have; label coverage.
- **Trials:** 3 per task per run.
- **Graders, in order:**
  1. **Code (outcome):** hidden tests pass, other tests still pass, lint and types clean, no test deleted or weakened, the mock PR is green and every review thread is answered, QA proof matches the real end state.
  2. **Model (rubric):** one isolated judge per criterion, 0–4 with anchors and an "unknown" exit: root cause and a minimal diff, tests that would catch a regression, PR and review hygiene, QA thoroughness. Grades the outcome and the evidence, not a fixed order of steps.
  3. **Human:** the maintainer's Agree / Disagree on a sample of model grades each run, to calibrate the judge.
- **Metrics:** completion = trials passing every code check ÷ trials that ran (errored trials shown apart); rubric = the suite's weighted average over known criterion grades, scaled to 0–100, shown with graded, ungraded and unknown counts ("incomplete" when a required criterion is unknown). Run detail also shows pass@3 and pass^3, turns, tool calls, tokens and time.
- **Capability then regression:** the suite starts as a capability suite. A task moves to the regression suite once it passes reliably and the maintainer has validated it.
- **Read the transcripts:** the transcript viewer is part of the eval, not an extra.

## 5. Build slices

| # | Slice | Done when |
|---|---|---|
| 1 | **Visualise + foundation** (built) | Skill map and workflow map pass `verify-skiller`; icon, style, arm64 dmg and updater in place. |
| 2 | **Engine and contracts + Overview** | `src/engine` behind `SkillerApi`; revision, scope, member and proposal types defined; a headless engine and the app return the same Overview for the fixture home; a minimal two-client server read proves private records can't be fetched through the team API; Overview drives pass (empty, normal, large library). |
| 3 | **Skills lifecycle** | In a fake home, drives add from a local git fixture by URL, create, edit (in-app and external), sync missing, resolve drift and clash, delete (installs vs source) and undo; partial failures retry; unrelated files untouched; Cursor's user-skill folder confirmed or shown as unsupported. |
| 4 | **First workflow map** | The chosen playbook's map with List, Find, Focus and source lines; unresolved references visible; keyboard-only drive passes. |
| 5 | **Built-in agent + Eval Studio + one trial** | Serra's agent layer ported (T3 and ACP, with a fake ACP agent for tests); a suite is drafted, test-drafted, approved (digest enforced) and run for one trial in the sandbox; the sandbox is proven (no access to the real home, repos or network beyond loopback and the model API); cancel and restart behave. |
| 6 | **Runs and score over time** | k = 3 runs with seeded known outcomes show exact counts; the two plots, cohort gaps and version ticks render; run compare and the transcript viewer work; Agree / Disagree is stored beside the original grade; Overview and Skills show evidence. |
| 7 | **Team server** | `skiller server` with the gateway, pairing and members; two clients and a server prove: private data stays private, share, suggest, stale-base block, approve, reversal, team update with a local-edit conflict, offline and reconnect, version mismatch message; a team eval run on the server by the owner, with subscription vs API-key permissions (section 7). |
| 8 | **v1 acceptance** | End-to-end private and team journeys pass on the packaged dmg and a headless server; checks, tests, `verify-skiller` evidence and changelog done. Team is part of v1, not a later promise. |

## 6. What to reuse from Serra

| Serra | For Skiller |
|---|---|
| `src/agent/{backend,acp,acp-agents,t3,pool,select,worktree,runs-view}.ts`, `docs/agent-backends.md` | The built-in agent: one port, T3 and ACP backends, per-run backend and model, waiting questions, resume |
| `src/handlers/{index,context}.ts`, `app/main/{router,host,servers}.ts` | The engine API shape, the router between local engine, host and server |
| `src/gateway/{server,client,cert,listen,state,pairing,words,ssh,events,health}.ts`, `src/status-socket.ts`, `scripts/install.sh`, `docs/linux.md` | Team server transport, pairing, device revoke, event streams, headless install (no Slack parts) |
| `src/proposals.ts`, `src/handlers/proposals.ts`, `screens/Proposals.tsx`, `screens/proposals/DiffView.tsx` | Proposal review with base checks, backups and undo, rewritten for skill revisions |
| `screens/chat/{RunChat,ChatParts}.tsx` | Eval Studio's agent pane and the transcript viewer |
| `screens/settings/{AgentBackend,Servers}.tsx`, `shell/AddSheet.tsx`, `ui/{Dialog,Toast,Segmented}.tsx` | Settings, Add sheet, dialogs and toasts, restyled to style.md |
| `evals/compare.ts`, `evals/live.ts` (rubric grading by a second model) | Paired run compare and model grading |

Not reused: Slack and chat adapters, knowledge pages, meetings.

## 7. Decided by the maintainer (3 Dec 2026)

The three open questions are answered. The build follows these answers wherever an earlier section of this plan still says "open question".

1. **Team roles.** Whoever creates the team is its **owner** and manages team access, including who is an **admin**. Everyone else is a **member**: they read the team's skills and workflows and can pull a copy of a skill onto their own Mac. Nothing installs itself on another member's Mac.
2. **Team evals.** The owner and admins run team evals **on the team server**, which needs an agent installed there. If that agent is signed in with a subscription login (Claude, Antigravity), only the owner may run evals, so nobody else uses the owner's subscription. If it runs on an API key (for example pi), the owner or an admin can allow other users to run evals.
3. **First workflow.** bald-mode's **bug-fix** playbook (`skills/bald-mode/playbooks/bug-fix.md`). The map follows it into **opening-a-pr** and then **babysit**. The eval fixture is a small fixture repo inside the Skiller repo, not one of the maintainer's other repos.

**How the build reads answer 1 (the maintainer, 3 Dec: the creator is the owner who manages the team):** members only read and pull, so sharing a skill, suggesting a change, undoing and proposing a team suite are owner and admin actions. The owner's share, suggestion, undo and team suite publish directly, with no review: the audit log records them as owner-published, and each can still be undone as a reversal. An admin's is a proposal that the owner or another admin approves; the author never approves their own. A member sees team skills, workflows and scores (read-only), and **Get a copy** on a team skill.

Defaults still standing: maps from the files are read-only (workflows you build are kept apart, in `.skiller/workflows/`); the folder for new skills is asked on the first create.

## 8. Design decisions

The plan was drafted by three models (Claude, Codex, Gemini) and merged over three rounds. Where they disagreed, this is how it was settled.

| # | Disagreement | Positions | Settled as |
|---|---|---|---|
| D1 | Score over time | One chart with two lines (Claude, Gemini) vs two aligned plots split by cohort (Codex) | Two aligned plots on one date axis, cohort gaps, skill-version ticks. Agreed in round 2. |
| D2 | Headline completion number | pass^k (Gemini) vs single-trial success with the count (Claude, Codex) | Trials finished correctly ("26/30"), the maintainer's own words; pass@3 and pass^3 in run detail. Agreed in round 2. |
| D3 | Navigation | Mode switch This Mac / Team with the Inbox under Evals (lead's merge) vs Inbox as its own place and scope as a filter (Codex, Gemini) | Five places including Inbox, a footer Team tile, scope as an inline filter, Settings and ⌘K. Settled in round 3 for Codex's and Gemini's reasons: a mode hides team work and splits one list in two. |
| D4 | Who owns workflows | An overlay file over the router (Gemini) vs derived only (Claude) vs left open (Codex) | Derived from the files, read-only in v1, marked as a default the maintainer can change. Agreed in round 2. |
| D5 | Slice order | 5, 6 or 8 slices; when team lands | 8 slices; engine and a two-client privacy check early (slice 2); one sandboxed trial before score history; team is part of v1. Agreed in round 2. |
| D6 | Health states | Pass/fail (Claude) vs evidence states (Codex) | Evidence (untested · pass · fail · stale) against each suite's pass policy, plus an errored run status kept apart from failure (Gemini's addition). |
| D7 | Before approval | Dry-run 1 (Gemini) vs no execution before approval (Codex) | An optional, bounded **Test draft** that never counts, with an explicit Start test (Codex's round 3 edit). |
| D8 | Editing a skill | Open in your editor (Claude) vs in-app editor (Codex, Gemini) | Both: in-app for `SKILL.md`, external for multi-file skills; imported and team skills go through Save draft, then Apply locally or Submit proposal. |
| D9 | Suite size | 8 (Gemini), 8–12 (Claude), 20–50 per Anthropic | 6–8 verified seed tasks to keep approval reviewable, grown with Add failure as task; never invent failures the playbook doesn't have. |
| Q3 | Third open question | Workflow editing (lead) vs where team evals run (Gemini) | Swapped: where team evals run is the real unknown; workflow editing became a marked default. Codex accepted in round 3 on condition the default stays provisional. |

Round 3 also caught claims that went past what the maintainer decided (Codex): the diagram and slice 7 had committed to running team evals on the server, and the rubric rule differed between sections 2 and 4. Both were fixed.
