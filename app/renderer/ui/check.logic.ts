// The Check tab's pure half ("Does it fire?"): the cap on the Run button, the score and its before → after, each
// prompt's outcome in a glyph and a word, the Skills list's Used and Check cells, and the strip's counts. No React.
import type { CheckAnswerView, CheckPick, CheckResultView, CheckRunView, CheckSummary, CheckView, LibrarySkill, UsageView } from '../../../src/engine/types.ts';
import { day } from './when.ts';

/** What one Run costs at most, said before it starts: "≤ 2 min each · ≤ $1". The prompts are on screen to count. */
export const capLine = (l: CheckView['limits']): string =>
  `≤ ${l.secondsEach % 60 === 0 ? `${l.secondsEach / 60} min` : `${l.secondsEach}s`} each · ≤ $${l.spendUsd}`;

export const score = (r: Pick<CheckRunView, 'right' | 'total'>): string => `${r.right}/${r.total}`;

/** Before → after on the same prompts: "▲ +2", "▼ −1", "= same". Null with no before. */
export function delta(before: Pick<CheckRunView, 'right'> | null | undefined, after: Pick<CheckRunView, 'right'> | null | undefined): { text: string; tone: 'up' | 'down' | 'same' } | null {
  if (!before || !after) return null;
  const d = after.right - before.right;
  if (d > 0) return { text: `▲ +${d}`, tone: 'up' };
  if (d < 0) return { text: `▼ −${-d}`, tone: 'down' };
  return { text: '= same', tone: 'same' };
}

/**
 * The check's name, everywhere it shows (the Check tab, the tour). Options, one line to swap:
 * - `use`: "Does your agent use it?" (the pick: says who and what, no jargon)
 * - `fire`: "Does it fire?" (the alpha's name)
 * - `pick`: "Will your agent pick it?"
 */
const CHECK_NAMES = { use: 'Does your agent use it?', fire: 'Does it fire?', pick: 'Will your agent pick it?' } as const;
export const CHECK_NAME: string = CHECK_NAMES.use;

/** The two kinds of prompt, as their lists are headed. */
export const PROMPT_KIND = { should: 'Should use it', shouldNot: 'Should leave it alone' } as const;

/**
 * The two halves of a score, in a sentence: "Used it 1 of 3 times it should · left it alone 3 of 3 times it
 * shouldn't", and prompts with no answer.
 */
export const splitLine = (r: Pick<CheckRunView, 'fires' | 'quiet' | 'errors'>): string =>
  [
    r.fires.of ? `used it ${r.fires.right} of ${r.fires.of} times it should` : null,
    r.quiet.of ? `left it alone ${r.quiet.right} of ${r.quiet.of} times it shouldn't` : null,
    r.errors ? `${r.errors} got no answer` : null,
  ].filter(Boolean).join(' · ').replace(/^./, (c) => c.toUpperCase());

/** One half's count, for its list's heading: should use it 1/3, should leave it alone 3/3. Null for a half with no prompts. */
export const groupScore = (r: Pick<CheckRunView, 'fires' | 'quiet'>, should: boolean): { right: number; of: number } | null => {
  const half = should ? r.fires : r.quiet;
  return half.of ? { right: half.right, of: half.of } : null;
};


/** Where a run ran and what it cost: "Claude Code · alone · $0.18", or "with your 7 skills" when your others were installed. */
export const runMeta = (r: Pick<CheckRunView, 'agent' | 'others' | 'costUsd'>): string =>
  [r.agent, r.others > 0 ? `with your ${r.others} skill${r.others === 1 ? '' : 's'}` : 'alone', money(r.costUsd)].filter(Boolean).join(' · ');

const money = (usd: number | null): string | null => (usd === null ? null : `$${usd.toFixed(2)}`);

/** A comparison's verdict in one word, for its prompt's row: the skill helps, hurts, or makes no difference. */
export function pickWord(pick: CheckPick | null): { word: string; tone: 'right' | 'wrong' | 'quiet' } | null {
  switch (pick) {
    case 'with': return { word: 'helps', tone: 'right' };
    case 'without': return { word: 'hurts', tone: 'wrong' };
    case 'same': return { word: 'no difference', tone: 'quiet' };
    case null: return null;
  }
}

/** One side of a comparison, under its answer: "fired · $0.04", or where it is. */
export function answerMeta(a: Pick<CheckAnswerView, 'state' | 'loaded' | 'costUsd' | 'reason'>, withSkill: boolean): string {
  if (a.state === 'running') return 'answering…';
  if (a.state !== 'done') return a.reason ?? a.state;
  return [withSkill ? (a.loaded ? 'used it' : 'missed it') : null, money(a.costUsd)].filter(Boolean).join(' · ');
}

export type Outcome = { glyph: string; word: string; tone: 'right' | 'wrong' | 'quiet' };

/** One prompt's outcome: ✓ or ✗ with what the agent did (used it, missed it, left it alone), or where it is. */
export function outcome(r: Pick<CheckResultView, 'state' | 'right' | 'should'>): Outcome {
  switch (r.state) {
    case 'queued': return { glyph: '·', word: 'waiting', tone: 'quiet' };
    case 'running': return { glyph: '…', word: 'checking', tone: 'quiet' };
    case 'fired': return { glyph: r.right ? '✓' : '✗', word: 'used it', tone: r.right ? 'right' : 'wrong' };
    case 'quiet': return { glyph: r.right ? '✓' : '✗', word: r.should ? 'missed it' : 'left it alone', tone: r.right ? 'right' : 'wrong' };
    case 'error': return { glyph: '!', word: 'error', tone: 'wrong' };
    case 'cancelled': return { glyph: '–', word: 'cancelled', tone: 'quiet' };
  }
}

/** How far a run is: "3 of 6". */
export const progress = (r: Pick<CheckRunView, 'results'>): string =>
  `${r.results.filter((x) => x.state !== 'queued' && x.state !== 'running').length} of ${r.results.length}`;

/** The Skills list's Test cell: the last score, its change, or that it runs; "" with no check. */
export function checkCell(c: CheckSummary | undefined, deep: 'untested' | 'pass' | 'fail' | 'stale' = 'untested', tasks: { done: number; of: number } | null = null): { text: string; delta: ReturnType<typeof delta>; label: string } {
  // No quick test score but a work test result: the cell says it the way the result does, "3/3 done", so Tested
  // never counts a blank row. One phrase per outcome everywhere: a work test "3/3 done", a quick test "4/6 right".
  const deepCell = deep === 'untested' ? null : {
    text: tasks ? `${tasks.done}/${tasks.of} done` : deep === 'pass' ? 'done' : 'not done',
    delta: null,
    label: `${tasks ? `${tasks.done}/${tasks.of} done` : deep === 'pass' ? 'done' : 'not done'}${deep === 'stale' ? ', edited since' : ''}`,
  };
  if (!c) return deepCell ?? { text: '', delta: null, label: 'not tested' };
  if (c.running && !c.last) return { text: 'testing…', delta: null, label: 'testing' };
  if (!c.last) return deepCell ?? { text: '', delta: null, label: 'not tested' };
  // A run with errors has no score to show: some prompts never got an answer.
  if (c.last.errors > 0) return { text: 'incomplete', delta: null, label: `incomplete: ${c.last.errors} error${c.last.errors === 1 ? '' : 's'}` };
  const d = delta(c.before, c.last);
  return { text: score(c.last), delta: d, label: `${score(c.last)} right${d ? `, ${d.text} from ${c.before ? score(c.before) : ''}` : ''}${c.edited ? ', edited since' : ''}` };
}

/** A work test's tasks done for the Check cell: the suite whose verdict the skill's state comes from. */
export const evidenceTasks = (e: { state: string; suites: { state: string; tasks: { done: number; of: number } | null }[] } | undefined): { done: number; of: number } | null =>
  (e?.suites.find((s) => s.state === e.state && s.tasks) ?? e?.suites.find((s) => s.tasks))?.tasks ?? null;

/** Uses in the window, "30×"; "" for none (the row says not used instead). */
export const usesText = (n: number | undefined): string => (n ? `${n}×` : '');

/** A check that counts as Tested: a finished run with at least one prompt answered. One where every prompt errored proves nothing. */
export const hasScore = (c: CheckSummary | undefined): boolean => !!c?.last && c.last.errors < c.last.total;

/** The strip over Skills: used and not used (only with logs to read), and tested. */
export function stripCounts(names: string[], usage: UsageView | undefined, checks: CheckSummary[], deep: Iterable<string> = [], asked: ReadonlySet<string> = new Set()): { used: number | null; quiet: number | null; checked: number } {
  const unique = [...new Set(names)];
  // Tested: a quick test's score, or a work test with a verdict. Either is proof the row can show.
  const checked = new Set([...checks.filter(hasScore).map((c) => c.skill), ...deep]);
  if (!usage || usage.sources.length === 0) return { used: null, quiet: null, checked: unique.filter((n) => checked.has(n)).length };
  const used = unique.filter((n) => (usage.skills[n]?.uses ?? 0) > 0).length;
  return { used, quiet: unique.filter((n) => isQuiet(usage.skills[n]?.uses ?? 0, asked.has(n))).length, checked: unique.filter((n) => checked.has(n)).length };
}

/** The skills an agent loads only when you name them (`loading: 'asked'`). */
export const askedNames = (library: readonly Pick<LibrarySkill, 'name' | 'loading'>[]): Set<string> => new Set(library.filter((l) => l.loading === 'asked').map((l) => l.name));

/** Not used: no use, and an agent was free to load it. One that loads only when asked is waiting for you, not unused. */
export const isQuiet = (uses: number, asked: boolean): boolean => uses === 0 && !asked;

/** Whose sessions loaded a skill, for the Used cell's hover: "4 yours · 8 your agents'". */
const usesSplit = (u: UsageView['skills'][string] | undefined): string | undefined =>
  u ? [u.byYou ? `${u.byYou} in your sessions` : null, u.uses > u.byYou ? `${u.uses - u.byYou} in sessions your agents started` : null].filter(Boolean).join(' · ') || undefined : undefined;

/** Tokens a skill's line takes in every session that may load it, about: its name and description, four characters a token, as `skiller week` counts. */
export const listingCost = (s: { name: string; description: string }): number => Math.max(1, Math.round((s.name.length + s.description.length + 5) / 40)) * 10;

/** The Used cell's hover: whose sessions, or for a skill nothing loaded in the window, when something last did and what its line costs all the same. */
export const usesTip = (usage: Pick<UsageView, 'skills' | 'older'> | undefined, name: string, cost: number | null = null): string | undefined => {
  const last = usage?.older[name];
  return usesSplit(usage?.skills[name]) ?? ([last ? `Last used ${day(last)}` : null, cost === null ? null : `Its description takes about ${cost} tokens in every session`].filter(Boolean).join(' · ') || undefined);
};

/** Where the uses come from, for the strip's ⓘ: "Claude Code (312 sessions), Codex (40)". */
export const usageSources = (u: UsageView): string => u.sources.map((s, i) => `${s.label} (${s.sessions}${i === 0 ? ' sessions' : ''})`).join(', ');

/** The goal the agent gets when you press Improve on a check. */
export const IMPROVE_GOAL = 'Load it for the requests it missed, and not for the ones that aren\'t its job.';

/** Whether to offer Improve: some prompt went wrong, and the skill is yours to edit. */
export const canImprove = (v: Pick<CheckView, 'last' | 'compares'>, editable: boolean): boolean =>
  editable && ((v.last?.results.some((r) => r.right === false) ?? false) || v.compares.some((c) => !c.edited && (c.pick === 'without' || c.pick === 'same')));

/** Blank prompts to write by hand: three of each kind. */
export const blankPrompts = (): { id: string; text: string; should: boolean }[] =>
  [...[1, 2, 3].map((i) => ({ id: `s${i}`, text: '', should: true })), ...[1, 2, 3].map((i) => ({ id: `n${i}`, text: '', should: false }))];

/** What the big number says: the score, or "Incomplete" when prompts errored (their split line says how many). */
export const headline = (r: Pick<CheckRunView, 'right' | 'total' | 'errors'>): { text: string; complete: boolean } =>
  r.errors > 0 ? { text: 'Incomplete', complete: false } : { text: score(r), complete: true };

/** What a comparison runs in, said on it: an empty folder, plus your other skills on both sides when ticked. */
export const compareSetup = (others: number): string =>
  others > 0 ? `Your ${others} other skill${others === 1 ? '' : 's'} on both sides · empty folder, read and search only` : 'Empty folder, read and search only';
