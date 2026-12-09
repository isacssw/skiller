// The score strip's pure half: where each run sits on the shared date axis, where the line breaks for a cohort
// change, where a skill's revision tick goes, and how a point reads in words. No React, so tests import it.
import type { ScorePoint } from '../../../../src/engine/model.ts';
import type { ScoreGap, ScoreTick, ScoreView } from '../../../../src/engine/types.ts';

type PlotPoint = {
  run: string;
  number: number;
  x: number;
  /** Passed ÷ ran, 0–1; null when nothing ran. */
  completion: number | null;
  /** 0–100; null when nothing was graded. */
  rubric: number | null;
  /** A partial run: drawn hollow. */
  hollow: boolean;
  incomplete: boolean;
};

export type Plot = {
  points: PlotPoint[];
  /** Runs per cohort, in order: the line breaks between segments. */
  segments: string[][];
  gaps: { x: number; label: string }[];
  ticks: { x: number; skill: string; run: string }[];
  /** Date labels under the axis. */
  axis: { x: number; label: string }[];
};

const DAY = 86_400_000;

/** A date as the axis says it: "Dec 1". */
export const shortDate = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/**
 * Places runs on one date axis between `pad` and `width - pad`. Runs stay in date order and at least `minGap` apart
 * (runs minutes apart would otherwise sit on top of each other). Errored runs ran nothing: they're in the table,
 * not on the plots.
 */
export function layoutPlot(points: ScorePoint[], gaps: ScoreGap[], ticks: ScoreTick[], width: number, pad = 18, minGap = 14): Plot {
  const shown = points.filter((p) => p.status !== 'errored');
  if (!shown.length) return { points: [], segments: [], gaps: [], ticks: [], axis: [] };
  const t = shown.map((p) => Date.parse(p.date));
  const first = t[0] ?? 0;
  const last = t.at(-1) ?? first;
  const span = Math.max(last - first, DAY);
  const inner = Math.max(width - 2 * pad, 1);
  const xs = t.map((v) => (shown.length === 1 ? pad + inner / 2 : pad + ((v - first) / span) * inner));
  for (let i = 1; i < xs.length; i++) xs[i] = Math.max(xs[i] ?? 0, (xs[i - 1] ?? 0) + minGap);
  const end = xs.at(-1) ?? 0;
  if (end > width - pad && xs.length > 1) {
    const from = xs[0] ?? pad;
    const scale = (width - pad - from) / (end - from);
    for (let i = 0; i < xs.length; i++) xs[i] = from + ((xs[i] ?? 0) - from) * scale;
  }
  const at = new Map(shown.map((p, i) => [p.run, xs[i] ?? 0]));
  const placed: PlotPoint[] = shown.map((p, i) => ({
    run: p.run, number: p.number, x: xs[i] ?? 0,
    completion: p.completion.ran ? p.completion.passed / p.completion.ran : null,
    rubric: p.rubric.score, hollow: p.status === 'partial', incomplete: p.rubric.incomplete,
  }));
  const breaks = new Set(gaps.map((g) => g.before));
  const segments: string[][] = [];
  for (const p of shown) {
    if (!segments.length || breaks.has(p.run)) segments.push([]);
    segments.at(-1)?.push(p.run);
  }
  const gapMarks = gaps.flatMap((g) => {
    const i = shown.findIndex((p) => p.run === g.before);
    const prev = i > 0 ? xs[i - 1] : undefined;
    const here = xs[i];
    return prev === undefined || here === undefined ? [] : [{ x: (prev + here) / 2, label: g.label }];
  });
  const tickMarks = ticks.flatMap((k) => { const x = at.get(k.run); return x === undefined ? [] : [{ x, skill: k.skill, run: k.run }]; });
  const firstPoint = shown[0];
  const lastPoint = shown.at(-1);
  const axis = shown.length <= 8
    ? shown.map((p, i) => ({ x: xs[i] ?? 0, label: shortDate(p.date) }))
    : [firstPoint, lastPoint].flatMap((p) => (p ? [{ x: at.get(p.run) ?? 0, label: shortDate(p.date) }] : []));
  // One label per day (runs on the same day share it), and none crowding the one before.
  const days: Plot['axis'] = [];
  for (const a of axis) {
    const prev = days.at(-1);
    if (days.some((d) => d.label === a.label) || (prev && a.x - prev.x < 40)) continue;
    days.push(a);
  }
  return { points: placed, segments, gaps: gapMarks, ticks: tickMarks, axis: days };
}

/** "7/9" and the errored trials apart: "7/8 · 1 errored". */
export function completionText(p: ScorePoint): string {
  const c = p.completion;
  return `${c.passed}/${c.ran}${c.errored ? ` · ${c.errored} errored` : ''}`;
}

/** The rubric score, "incomplete" when a required criterion is unknown. */
export const rubricText = (p: ScorePoint): string => (p.rubric.score === null ? '—' : `${p.rubric.score}${p.rubric.incomplete ? ' · a grade missing' : ''}`);

/**
 * How many trials the rubric covers. "Not fully scored": the judge answered "can't tell" on at least one criterion;
 * "not graded": no judge ran.
 */
export const gradedText = (p: ScorePoint): string => `${p.rubric.graded} fully scored · ${p.rubric.unknown} not fully scored · ${p.rubric.ungraded} not graded`;

/** The rubric tile's heading: "Rubric · 2 of 3 trials not fully scored", and trials no judge ran apart. */
export function rubricEyebrow(p: ScorePoint | null): string {
  if (!p) return 'Rubric';
  const r = p.rubric;
  const of = r.graded + r.unknown + r.ungraded;
  return ['Rubric', r.unknown ? `${r.unknown} of ${of} trial${of === 1 ? '' : 's'} not fully scored` : '', r.ungraded ? `${r.ungraded} not graded` : ''].filter(Boolean).join(' · ');
}

/** A fraction as a percentage, or "—". */
export const pct = (v: number | null): string => (v === null ? '—' : `${Math.round(v * 100)}%`);

/** The suite's pass policy in words, the ⓘ beside Trials passed: "A run passes when at least 75% of trials pass every check." */
export const policyLine = (passAt: number | null): string => (passAt === null ? 'The suite has no pass policy.' : `A run passes when at least ${pct(passAt)} of trials pass every check.`);

/** What a point says against the pass policy, in one word. Never PASS for a partial or incomplete run. */
export function verdictWord(p: ScorePoint): 'PASS' | 'FAIL' | 'PARTIAL' | 'INCOMPLETE' | 'ERRORED' | 'SMOKE TEST' | 'NO VERDICT' {
  if (p.verdict === 'pass') return 'PASS';
  if (p.verdict === 'fail') return 'FAIL';
  if (p.status === 'partial') return 'PARTIAL';
  if (p.status === 'errored') return 'ERRORED';
  if (p.rubric.incomplete) return 'INCOMPLETE';
  if (p.smoke) return 'SMOKE TEST';
  return 'NO VERDICT';
}

/** The latest point that ran something: the headline numbers. */
export const headline = (points: ScorePoint[]): ScorePoint | null => [...points].reverse().find((p) => p.status !== 'errored') ?? null;

/** The strip's primary action: no suite → Draft eval; an approved suite → Run eval; running → View run. */
export function primaryAction(view: Pick<ScoreView, 'suite' | 'running'> | undefined): 'draft' | 'run' | 'view' | 'review' {
  if (view?.running) return 'view';
  if (!view?.suite) return 'draft';
  return view.suite.approved !== null ? 'run' : 'review';
}

/** With no run yet, the next step in words, naming the header's button: Draft eval, Review draft, Run eval, View run. */
export function emptyNext(view: Pick<ScoreView, 'suite' | 'running'> | undefined, noSuite?: string): string {
  if (view?.running) return 'A run is going: View run to follow it.';
  if (!view?.suite) return noSuite ?? 'Deep check to score it.';
  return view.suite.approved !== null ? 'Run deep check to score it.' : `Review draft to approve suite v${view.suite.version}, then run it.`;
}

/**
 * The strip with nothing to plot: a title and the line under it. Runs that couldn't be read (the team server offline,
 * or speaking another version) say so, with the reason: "No eval runs yet" would claim there are none.
 */
export function emptyScore(view: Pick<ScoreView, 'suite' | 'running'> | undefined, noSuite?: string, unread?: { whose: string; why: string }): { title: string; next: string } {
  if (unread) return { title: `Can't read ${unread.whose} runs now`, next: unread.why };
  return { title: 'No deep check runs yet', next: emptyNext(view, noSuite) };
}

/** Skills whose revision in a run differs from the one on disk now: what the map marks while viewing that run. */
export function changedSince(revisions: Record<string, string>, current: Record<string, string | null>): string[] {
  return Object.keys(revisions).filter((name) => current[name] !== revisions[name]).sort();
}

/** A revision, short. */
export const rev = (hash: string | null): string => (hash ? hash.slice(0, 7) : 'gone');

/** Where a run ran, as the inspector says it: This Mac, or the team's name for a run on its server. */
export const whereRan = (host: 'mac' | 'server', team: string | undefined): string => (host === 'mac' ? 'This Mac' : team ?? 'Team server');

/**
 * Where a tick's label sits under the axis so it never runs past the plot's edges (`width`, after `left` px of room
 * on the left): centred on the tick, or held to the edge it would cross.
 */
export function tickLabel(x: number, label: string, width: number, left = 0): { x: number; anchor: 'start' | 'middle' | 'end' } {
  const half = (label.length * 5.8) / 2;
  if (x - half < -left) return { x: Math.max(-left, x - 4), anchor: 'start' };
  if (x + half > width) return { x: Math.min(width, x + 4), anchor: 'end' };
  return { x, anchor: 'middle' };
}
