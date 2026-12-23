# Skiller UI style

Calm, dark and high end, after Serra and T3 Code: a near-black canvas, panels a step above it, hairline borders, normal type weights and little copy. The app icon (`assets/brand/logo-chosen/skiller-bold-grave-nodrop.svg`, the knife with blood on the blade) gives the accent: blood. A second, `spirit`, means only that an agent is at work.

## Rules

- **Quiet surfaces.** The canvas is `void`; cards, drawers and dialogs are `panel`; a hovered or selected row is `ink`. Depth comes from the surface step and a hairline, not from thick outlines. Dialogs and menus may carry a soft shadow.
- **Hairlines.** Borders are 1 px in `line` (alpha on white, so they sit right on any surface); a control's edge is `line-strong`.
- **Type.** System font. Titles `font-semibold`, labels and names `font-medium`, body normal. Labels are small sentence case in `grave`; no spaced capitals. Badges are small lowercase pills.
- **Blood only where something needs you.** A failure, drift, a missing file, a destructive action, the Inbox count, and the logo. Never for decoration, selection or a healthy state. Red text uses `blood-hot` for contrast.
- **Primary is bone.** The one action that matters on a screen is a bone button with dark text. Everyday buttons are `handle`; quiet ones `ghost`.
- **Spirit only while an agent works.** Drafting, testing, a run, an agent's edit: `<Working>` (the orb and a glint on its words). Nothing static is spirit.
- **Status colour.** `up` (green) marks a healthy connection. Selection is neutral: a raised fill and a thin bone edge.
- **Few words.** One short line under a title. Rules, legends and plumbing sit in a tooltip or a disclosure until asked for. Don't narrate what isn't wrong.

## Words

One name per concept, everywhere it shows. `pnpm lint:repo` fails a renderer string that uses a retired name.

| Say | Not | Means |
| --- | --- | --- |
| Session | run, chat, thread | one conversation you started with an agent; the ones your agents start are only counted |
| Did it follow the skill? done / skipped / unclear | compliance, adherence, score | each instruction of a skill, as your agent reads the session: `skipped` is blood, `unclear` stays quiet |
| Asked for, not loaded | missed, failed to trigger | you named the skill and it never got in, with why |
| When asked | manual, disabled, unused | a skill that loads only when you type its name: never "not used", and its test is only of the work |
| Make the skill clearer | Fix the skill | the edit your agent proposes after a skipped instruction: one session doesn't prove the skill wrong |
| Test, Does your agent use it? | trigger test, eval, Does it fire? (for this) | six prompts sent to your agent: does it load the skill when it should, and only then |
| Does it do the job? | Deep check, Eval Studio | three tasks and what counts as done |
| Calls | Map | the skills this skill calls, with missing ones marked |
| Used, Not used | popular, quiet | loaded in the last 30 days by your agents (session logs), or not |
| Tested, Test | Checked, Check | a skill with a test score, and the column that shows it. Check is for a session: Check the latest |
| Source changed | source differs, stale lock | the installer recorded another source than this copy comes from |
| Add 2 skills to Codex | Link to all agents, Sync | the links that let an agent load what it misses |
| Before / after | before and after, Compare before and after | two runs of a suite compared against its thresholds |
| Better / Worse / Mixed / Same (▲ ▼ ◆ =) | Helped, Hurt, No change | a comparison's verdict (`ui/verdict.logic.ts`) |
| Trials passed | Passed every check, Trials passed (all checks) | trials that passed every check, QA proof too: what the pass policy counts |
| Work done | Completion | every check but QA proof |
| Pass / Fail (✓ ✗) | PASS against the suite's pass policy… | a run against its suite's pass policy |

Status is a glyph or a colour dot plus a word or two, never a sentence. A definition goes behind an ⓘ (`InfoTip`), not in a line under the thing it defines.

## Colours

Slasher's values below; every theme fills the same tokens (Themes). `pnpm lint:repo` fails a `.tsx` file that uses a hex colour outside the palette constants of the map and the score plots (SVG attributes can't read Tailwind classes).

| Token | Value | Use |
| --- | --- | --- |
| `void` | `#09090b` | the canvas and sidebar |
| `panel` | `#0f0f11` | cards, drawers, dialogs |
| `ink` / `ink-hot` | `#17171b` / `#202026` | hovered and selected rows, the selected tab |
| `line` / `line-strong` | `#ffffff14` / `#ffffff24` | hairlines / control edges |
| `handle` | `#1c1c21` | secondary button fill |
| `grave` | `#92929c` | quiet text: labels, metadata (4.5:1 on every surface, `tests/contrast.test.ts`) |
| `fog` | `#aeaeb6` | secondary text |
| `bone` | `#ececef` | main text, the primary button |
| `up` | `#3ecf8e` | a healthy team connection, added diff lines (tint) |
| `blood` / `blood-hot` | `#e01e37` / `#f5626a` | the accent / red text on dark (4.5:1 on every surface) |
| `blood-soft` | `#e01e3726` | a blood badge's tint |
| `spirit` / `spirit-soft` | `#a58bff` / 16% of it | an agent at work: the orb, the glint, a running mark (one token: `styles.css`) |

## Components

Shared parts live in `app/renderer/ui/` (`Button`, `Badge`, `Input`, `Select`, `Toggle`, `Tile`, `Eyebrow`, `PageHeader`, `Tabs`, `Segmented`, `Dialog`, `Toast`, `Working`, `Skeleton`, `Icon`, `BrandMark`). Screens import from `ui/index.ts`, never from another screen (`pnpm lint:repo` checks).

- `Button`: `primary` (bone) for the one action, `handle` for everyday ones, `ghost` for quiet ones, `danger` for destructive confirmations. Raised tones carry a machined edge (a light line along the top). Not ready yet, a primary steps back to a dark raised fill with readable words, never a faded slab. `keys` shows its shortcut (`⌘↵`).
- `Badge`: `blood` (tinted) for DRIFT, FAIL, MISSING; `handle` for CLASH, SOURCE CHANGED; `outline` for BUILT-IN and NOT INSTALLED (a skill with no source is a filter, not a badge).
- `Icon`: small line icons drawn in-app (no icon package), always beside a text label or inside a named control.
- `Dialog`: centred, focus moves in on open, Tab stays inside, focus returns on close. With a `footer`, the body scrolls and a quiet "More below" bar shows while there is more.
- Drawers: `drawerClass` for the aside; `DrawerHeader` keeps the title and tabs in view while the body scrolls, with a soft shade once something passes under it.
- `Toast`: a quiet line with a quiet Undo; blood only when its action destroys something. A note goes with the screen it is about; one with Undo stays its 12 seconds anywhere.
- `Working`: the spirit orb and its words; `since` or `elapsed` adds "· 12s" once past 3 s.
- Selection (the current place, a selected row): a raised fill and a thin bone edge at its left.

## Motion

Fast, calm and physical, with one signature moment. What moves is `transform` and `opacity` (the compositor's work, so a list of hundreds keeps 120 fps), with named exceptions: the segmented control's slider also clips (`clip-path`), a count paints a registered integer, a fold opens its grid row, the tour's step dot widens, and the working glints sweep their background. No motion library. The numbers live in `ui/motion.logic.ts` (tested): three springs sampled into CSS `linear()` and set on `:root` by `ui/motion.ts` before the first paint, `--spring-snap` (a control under the finger, ~350 ms, no overshoot), `--spring-glide` (a drawer or panel, ~450 ms) and `--spring-pop` (a mark landing, a 3% overshoot); and `--ease-out` (colour, small fades), `--ease-out-expo` (arrivals) and `--ease-blade` (the cut). Exits are quicker than entrances. Entrances fill `backwards`, so a finished one leaves no transform to trap a fixed dialog.

- **The cut** (`.cut` in `styles.css`): when a test you watched run lands its score (`useLanded`), a blade of light swipes across the result, the score follows it in and counts up, a pass rings once in bone, and a miss takes a thin blood nick under its number. Never for an old result reopened. In the quick test, a work test's verdict and the tour's first score.
- **Counts** (`Count`): a number counts to its value in CSS (a registered `--count` integer); its own text is always the true number, so a screen reader or a drive never reads a half-counted one. The strip counts up once per launch.
- **Arrivals**: the first rows of Skills one after another once per launch (22 ms apart, the first 12); a screen from the sidebar rises in (200 ms), from ⌘1–⌘4 it is there at once; the skill drawer glides in on a spring and slips out in 140 ms, and another skill picked while it is open only crossfades its content; a dialog pops on a spring; ⌘K from the keyboard opens at once, from the sidebar it pops; a menu opens from its corner.
- **Controls**: the sidebar's bone mark, a tab's underline and a segmented pill slide to the choice on `--spring-snap` (by transform, or a clip for the pill); a switch's knob slides and gives under the finger; a button gives (scale .98).
- **Toast**: lands on a spring, sinks away when it goes; with Undo a hairline drains along its foot over the time left.
- **Loading** is a skeleton the size of what comes, crossed by a slow band of the theme's light (by transform), never "Loading…".
- **An agent at work** breathes: the spirit orb drifts and its halo pulses (2.4 s), and a glint passes along its words.
- **A theme change** crossfades the whole window (View Transitions).

`prefers-reduced-motion` turns all of it off: counts show their number, the cut never draws.

## Themes

Four dark themes fill the same tokens (`ui/theme.logic.ts`); Settings › General › Theme picks one, applied at once and kept on this Mac. `styles.css` `@theme` holds Slasher, the default, for the first paint (`pnpm lint:repo` keeps them equal). `tests/contrast.test.ts` checks every theme: each text colour 4.5:1 on every surface, a blood badge 4.5:1, bone 12:1 on the canvas, blood red (OKLCH hue 15–30°), spirit over 60° from blood and apart from `up`.

| Theme | Look | Spirit |
| --- | --- | --- |
| Slasher (default) | steel on near-black, a crimson blade | violet |
| Final Girl | warm oxblood dark, ivory type | candle amber |
| Creature | specimen-jar green-black | toxic acid green |
| Midnight | 3 a.m. blue-black, moonlit type | icy cyan |

The meanings never change with the theme: blood is what needs you, spirit an agent at work, bone the primary. `mood` is a theme's one atmospheric touch, a faint light at the top of the window, behind the sidebar and headers; at most 8% opaque, so text over it still meets AA (tests/contrast.test.ts).

## Keys

⌘K jumps to a skill or a screen. ⌘1 Sessions, ⌘2 Skills, ⌘3 Tests (⌘4 Inbox with a team) and ⌘, Settings; the sidebar's tooltips say so. Escape closes the top dialog, popover or drawer. A primary action whose key is bound shows it in the button (`Button keys="⌘↵"`). Focus always shows: a 2 px bone ring, offset 2; a field brightens its edge instead.
