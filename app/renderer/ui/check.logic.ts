// The Check tab's pure half ("Does it fire?"): the cap on the Run button, the score and its before → after, each
// prompt's outcome in a glyph and a word, the Skills list's Used and Check cells, and the strip's counts. No React.
import type { CheckAnswerView, CheckPick, CheckResultView, CheckRunView, CheckSummary, CheckView, UsageView } from '../../../src/engine/types.ts';

/** What one Run costs at most, said before it starts: "6 prompts · ≤ 2 min each · ≤ $1". */
export const capLine = (l: CheckView['limits']): string =>
  `${l.trials} prompt${l.trials === 1 ? '' : 's'} · ≤ ${l.secondsEach % 60 === 0 ? `${l.secondsEach / 60} min` : `${l.secondsEach} s`} each · ≤ $${l.spendUsd}`;

export const score = (r: Pick<CheckRunView, 'right' | 'total'>): string => `${r.right}/${r.total}`;

/** Before → after on the same prompts: "▲ +2", "▼ −1", "= same". Null with no before. */
export function delta(before: Pick<CheckRunView, 'right'> | null | undefined, after: Pick<CheckRunView, 'right'> | null | undefined): { text: string; tone: 'up' | 'down' | 'same' } | null {
  if (!before || !after) return null;
  const d = after.right - before.right;
  if (d > 0) return { text: `▲ +${d}`, tone: 'up' };
  if (d < 0) return { text: `▼ −${-d}`, tone: 'down' };
  return { text: '= same', tone: 'same' };
}

/** The two halves of a score, which the total blends: "loaded for 1 of 3 it should · stayed off 3 of 3 it shouldn't", and errors. */
export const splitLine = (r: Pick<CheckRunView, 'fires' | 'quiet' | 'errors'>): string =>
  [
    r.fires.of ? `loaded for ${r.fires.right} of ${r.fires.of} it should` : null,
    r.quiet.of ? `stayed off ${r.quiet.right} of ${r.quiet.of} it shouldn't` : null,
    r.errors ? `${r.errors} error${r.errors === 1 ? '' : 's'}, not scored` : null,
  ].filter(Boolean).join(' · ');

/** Where a run ran: "on Claude Code · alone · 48 s · $0.18", or "with your 7 skills" when your others were installed. */
export const runMeta = (r: Pick<CheckRunView, 'agent' | 'others' | 'seconds' | 'costUsd'>): string =>
  [`on ${r.agent}`, r.others > 0 ? `with your ${r.others} skill${r.others === 1 ? '' : 's'}` : 'alone', runCost(r)].filter(Boolean).join(' · ');

/** A comparison's verdict in one word, for its prompt's row: the skill helps, hurts, or makes no difference. */
export function pickWord(pick: CheckPick | null): { word: string; tone: 'right' | 'wrong' | 'quiet' } | null {
  switch (pick) {
    case 'with': return { word: 'helps', tone: 'right' };
    case 'without': return { word: 'hurts', tone: 'wrong' };
    case 'same': return { word: 'no difference', tone: 'quiet' };
    case null: return null;
  }
}

/** One side of a comparison, under its answer: "loaded it · 12 s · $0.04", or where it is. */
export function answerMeta(a: Pick<CheckAnswerView, 'state' | 'loaded' | 'seconds' | 'costUsd' | 'reason'>, withSkill: boolean): string {
  if (a.state === 'running') return 'answering…';
  if (a.state !== 'done') return a.reason ?? a.state;
  return [withSkill ? (a.loaded ? 'loaded it' : 'didn\'t load it') : null, runCost(a)].filter(Boolean).join(' · ');
}

/** How long and what it cost: "48 s · $0.18"; cost left out when the agent reports none. */
export function runCost(r: Pick<CheckRunView, 'seconds' | 'costUsd'>): string {
  const time = r.seconds === null ? null : r.seconds < 1 ? '< 1 s' : r.seconds < 90 ? `${r.seconds} s` : `${Math.round(r.seconds / 60)} min`;
  const cost = r.costUsd === null ? null : `$${r.costUsd.toFixed(2)}`;
  return [time, cost].filter(Boolean).join(' · ');
}

export type Outcome = { glyph: string; word: string; tone: 'right' | 'wrong' | 'quiet' };

/** One prompt's outcome: ✓ or ✗ with what the agent did (fired, missed, stayed off), or where it is. */
export function outcome(r: Pick<CheckResultView, 'state' | 'right' | 'should'>): Outcome {
  switch (r.state) {
    case 'queued': return { glyph: '·', word: 'waiting', tone: 'quiet' };
    case 'running': return { glyph: '…', word: 'checking', tone: 'quiet' };
    case 'fired': return { glyph: r.right ? '✓' : '✗', word: 'fired', tone: r.right ? 'right' : 'wrong' };
    case 'quiet': return { glyph: r.right ? '✓' : '✗', word: r.should ? 'missed' : 'stayed off', tone: r.right ? 'right' : 'wrong' };
    case 'error': return { glyph: '!', word: 'error', tone: 'wrong' };
    case 'cancelled': return { glyph: '–', word: 'cancelled', tone: 'quiet' };
  }
}

/** How far a run is: "3 of 6". */
export const progress = (r: Pick<CheckRunView, 'results'>): string =>
  `${r.results.filter((x) => x.state !== 'queued' && x.state !== 'running').length} of ${r.results.length}`;

/** The Skills list's Check cell: the last score, its change, or that it runs; "" with no check. */
export function checkCell(c: CheckSummary | undefined, deep: 'untested' | 'pass' | 'fail' | 'stale' = 'untested'): { text: string; delta: ReturnType<typeof delta>; label: string } {
  // No fire score but a deep check result: the cell says that, so Checked never counts a blank row.
  const deepCell = deep === 'untested' ? null : { text: `deep ${deep}`, delta: null, label: `deep check: ${deep}` };
  if (!c) return deepCell ?? { text: '', delta: null, label: 'not checked' };
  if (c.running && !c.last) return { text: 'checking…', delta: null, label: 'checking' };
  if (!c.last) return deepCell ?? { text: '', delta: null, label: 'not checked' };
  // A run with errors has no score to show: some prompts never got an answer.
  if (c.last.errors > 0) return { text: 'incomplete', delta: null, label: `incomplete: ${c.last.errors} error${c.last.errors === 1 ? '' : 's'}` };
  const d = delta(c.before, c.last);
  return { text: score(c.last), delta: d, label: `${score(c.last)} right${d ? `, ${d.text} from ${c.before ? score(c.before) : ''}` : ''}${c.edited ? ', edited since' : ''}` };
}

/** Uses in the window, "30×"; "" for none (the row says quiet instead). */
export const usesText = (n: number | undefined): string => (n ? `${n}×` : '');

/** The strip over Skills: used and quiet (only with logs to read), and checked. */
/** A check that counts as Checked: a finished run with at least one prompt answered. One where every prompt errored proves nothing. */
export const hasScore = (c: CheckSummary | undefined): boolean => !!c?.last && c.last.errors < c.last.total;

export function stripCounts(names: string[], usage: UsageView | undefined, checks: CheckSummary[], deep: readonly string[] = []): { used: number | null; quiet: number | null; checked: number } {
  const unique = [...new Set(names)];
  // Checked: a "Does it fire?" score, or a deep check with a verdict. Either is proof the row can show.
  const checked = new Set([...checks.filter(hasScore).map((c) => c.skill), ...deep]);
  if (!usage || usage.sources.length === 0) return { used: null, quiet: null, checked: unique.filter((n) => checked.has(n)).length };
  const used = unique.filter((n) => (usage.skills[n]?.uses ?? 0) > 0).length;
  return { used, quiet: unique.length - used, checked: unique.filter((n) => checked.has(n)).length };
}

/** The window uses are counted over, and from which logs: "last 30 days of Claude Code and Codex logs". */
export function usageWindow(u: Pick<UsageView, 'days' | 'sources'>): string {
  const names = u.sources.map((s) => s.label);
  const from = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `last ${u.days} days${from ? ` of ${from} logs` : ''}`;
}

/** Where the uses come from, for the strip's ⓘ: "Claude Code (312 sessions), Codex (40)". */
export const usageSources = (u: UsageView): string => u.sources.map((s, i) => `${s.label} (${s.sessions}${i === 0 ? ' sessions' : ''})`).join(', ');

/** A skill about code, which the optional deep check (a bug fixed on a sample repository) fits. */
export const isCoding = (name: string, description: string): boolean =>
  /\b(code|coding|bugs?|tests?|testing|tdd|pull requests?|PRs?|repos?|repository|commits?|refactor\w*|debug\w*|CI|lint\w*|deploy\w*|review)\b/i.test(`${name.replace(/-/g, ' ')} ${description}`);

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

/** What Compare answers compares, said on it: the skill alone against none, or with your other skills on both sides. */
export const compareSetup = (others: number, name: string): string =>
  `${others > 0 ? `Both sides have your ${others} other skill${others === 1 ? '' : 's'}; only ${name} differs` : `${name} alone, against no skills`} · an empty folder, read and search only`;
