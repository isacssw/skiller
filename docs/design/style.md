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
| Test, Does your agent use it? | trigger test, eval, Does it fire? (for this) | six prompts sent to your agent: does it load the skill when it should, and only then |
| Does it do the job? | Deep check, Eval Studio | three tasks and what counts as done |
| Calls | Map | the skills this skill calls, with missing ones marked |
| Used, Quiet | popular, unused | loaded in the last 30 days by your agents (session logs), or not |
| Before / after | before and after, Compare before and after | two runs of a suite compared against its thresholds |
| Better / Worse / Mixed / Same (▲ ▼ ◆ =) | Helped, Hurt, No change | a comparison's verdict (`ui/verdict.logic.ts`) |
| Trials passed | Passed every check, Trials passed (all checks) | trials that passed every check, QA proof too: what the pass policy counts |
| Work done | Completion | every check but QA proof |
| Pass / Fail (✓ ✗) | PASS against the suite's pass policy… | a run against its suite's pass policy |

Status is a glyph or a colour dot plus a word or two, never a sentence. A definition goes behind an ⓘ (`InfoTip`), not in a line under the thing it defines.

## Colours

Defined once in `app/renderer/styles.css` (`@theme`). `pnpm lint:repo` fails a `.tsx` file that uses a hex colour outside the palette constants of the map and the score plots (SVG attributes can't read Tailwind classes).

| Token | Value | Use |
| --- | --- | --- |
| `void` | `#09090b` | the canvas and sidebar |
| `panel` | `#0f0f11` | cards, drawers, dialogs |
| `ink` / `ink-hot` | `#17171b` / `#202026` | hovered and selected rows, the selected tab |
| `line` / `line-strong` | `#ffffff14` / `#ffffff24` | hairlines / control edges |
| `handle` | `#1c1c21` | secondary button fill |
| `grave` | `#8e8e98` | quiet text: labels, metadata (4.5:1 on every surface, `tests/contrast.test.ts`) |
| `fog` | `#a1a1aa` | secondary text |
| `bone` | `#ececef` | main text, the primary button |
| `up` | `#3ecf8e` | a healthy team connection, added diff lines (tint) |
| `blood` / `blood-hot` | `#e01e37` / `#f2596c` | the accent / red text on dark (4.5:1 on every surface) |
| `blood-soft` | `#e01e3726` | a blood badge's tint |
| `spirit` / `spirit-soft` | `#a58bff` / 16% of it | an agent at work: the orb, the glint, a running mark (one token: `styles.css`) |

## Components

Shared parts live in `app/renderer/ui/` (`Button`, `Badge`, `Input`, `Select`, `Toggle`, `Tile`, `Eyebrow`, `PageHeader`, `Tabs`, `Segmented`, `Dialog`, `Toast`, `Working`, `Skeleton`, `Icon`, `BrandMark`). Screens import from `ui/index.ts`, never from another screen (`pnpm lint:repo` checks).

- `Button`: `primary` (bone) for the one action, `handle` for everyday ones, `ghost` for quiet ones, `danger` for destructive confirmations. Raised tones carry a machined edge (a light line along the top). Not ready yet, a primary steps back to a dark raised fill with readable words, never a faded slab. `keys` shows its shortcut (`⌘↵`).
- `Badge`: `blood` (tinted) for DRIFT, FAIL, MISSING; `handle` for CLASH, STALE LOCK; `outline` for BUILT-IN and NOT INSTALLED (a skill with no source is a filter, not a badge).
- `Icon`: small line icons drawn in-app (no icon package), always beside a text label or inside a named control.
- `Dialog`: centred, focus moves in on open, Tab stays inside, focus returns on close. With a `footer`, the body scrolls and a quiet "More below" bar shows while there is more.
- Drawers: `drawerClass` for the aside; `DrawerHeader` keeps the title and tabs in view while the body scrolls, with a soft shade once something passes under it.
- `Toast`: a quiet line with a quiet Undo; blood only when its action destroys something.
- `Working`: the spirit orb and its words; `since` or `elapsed` adds "· 12s" once past 3 s.
- Selection (the current place, a selected row): a raised fill and a thin bone edge at its left.

## Motion

Fast and calm: 120–200 ms on one ease-out curve (`--ease-out`, `cubic-bezier(.2,.7,.2,1)` in `styles.css`). Hover changes colour only (120 ms); a button gives under the finger (scale .98) and loses its edge while pressed. A tab's underline and a segmented pill slide to the choice (160 ms, `.slider`). A drawer slides in from the right (180 ms, `.slide-in`, in `drawerClass`). A dialog pops on the optical centre (140 ms) over a scrim that dims and softly blurs the app; ⌘K pops the same way. A toast, a popover and something new in a list rise 4 px and fade in (160 ms, `.rise-in`). A fold opens to its content's height (160 ms, `.fold`). Loading is a skeleton the size of what comes (`Skeleton`, a slow 1.6 s sheen), never "Loading…" text.

The first-launch tour (`screens/onboarding/`) is the one slower thing: each step rises in (320 ms) with its rows one after another, the skills count up. An agent at work breathes: the spirit orb drifts and its halo pulses (2.4 s), and a glint passes along its words. `prefers-reduced-motion` turns all of it off.

## Keys

⌘K jumps to a skill or a screen. ⌘1 Skills, ⌘2 Tests (⌘3 Inbox with a team) and ⌘, Settings; the sidebar's tooltips say so. Escape closes the top dialog, popover or drawer. A primary action whose key is bound shows it in the button (`Button keys="⌘↵"`). Focus always shows: a 2 px bone ring, offset 2; a field brightens its edge instead.
